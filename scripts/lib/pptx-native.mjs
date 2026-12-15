// Native emitter boundary: turn a compiled scene and its structure into a plan for pptx-native.py.
import {constants} from 'node:fs';
import {readFile,writeFile,copyFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {validateScene,themeFor,color,textRuns} from './scene.mjs';
import {validateBrandContract,checkBrandSources} from './brand-contract.mjs';
import {pptxTool} from './presentation-tools.mjs';
import {python,temporaryFolder,dropTemporary} from './common.mjs';
import {chartFormats} from './chart-preview.mjs';

import {iconIndexFor,nativeIcon} from './icon-index.mjs';

// Check every requested icon against the brand's hashed library index before anything is built.
export async function checkIcons(structure,brand,getIndex=iconIndexFor(brand)) {
  const icons=structure.icons??[];if(!icons.length)return null;
  const index = await getIndex();
  const wrong = [];
  for (const {id,icon} of icons) {
    try { nativeIcon(index,id,icon); }
    catch (error) { wrong.push(error.message); }
  }
  if (wrong.length) throw new Error(wrong.join('\n'));
  return index.library;
}

export async function emitNativePptx({scene,structure={groups:[],connectors:[]},brand,output,base=process.cwd()}) {
  validateScene(scene);validateBrandContract(brand,{medium:'slides'});await checkBrandSources(brand);
  const native=brand.design.nativeTemplate,sl=brand.design.slides;
  if(Math.abs(sl.canvas.width-scene.canvas.width)>1||Math.abs(sl.canvas.height-scene.canvas.height)>1)throw new Error('Scene and brand canvas differ');
  const theme=themeFor(scene),hex=value=>color(value,theme),slides=[];
  for(const s of scene.slides) {
    const elements=[];
    for(const e of s.elements) {
      if(e.href)throw new Error(`${e.id}: the native emitter does not write hyperlinks yet; use pptx render`);
      const out={...e};
      if(e.type==='text'||e.type==='shape'&&e.text!==undefined){out.fontSize=e.fontSize??(e.role==='title'?theme.titleSize:theme.bodySize);out.color=hex(e.color??'text');}
      // Text with code goes to the writer as runs, so it never has to count characters the way JavaScript does.
      if(e.code){delete out.code;out.runs=textRuns(e);}
      if(e.fill)out.fill=hex(e.fill);
      if(e.stroke)out.stroke=hex(e.stroke);
      if(e.type==='line')out.color=hex(e.color??'accent');
      // A chart is written with its own embedded workbook. A linked Sheets chart belongs to Google and is not carried into PPTX.
      if(e.type==='chart'){delete out.sheetsChart;out.colors=(e.colors??['accent','#777777','#AAAAAA']).map(hex);out.ink=hex('text');out.ruleColor=hex('muted');out.labelSize=e.labelSize??14;const {value,axis,percent}=chartFormats(e);out.formats={value,axis,percent};}
      if(e.type==='table'){out.color=hex(e.color??'text');out.headerColor=hex(e.headerColor??e.color??'text');out.headerFill=hex(e.headerFill??'muted');out.bodyFill=hex(e.bodyFill??'background');out.fontSize=e.fontSize??theme.bodySize;out.ruleColor=hex('muted');}
      if(e.type==='image') {
        if(/^https?:/.test(e.src))throw new Error('Download authorized images to the workspace before PPTX rendering; no remote fetch during build');
        const path=resolve(base,e.src),bytes=await readFile(path);
        if(bytes.length>20*1024*1024)throw new Error('Image exceeds the supported size');
        const {imageSize}=await import('image-size'),dimensions=imageSize(bytes);
        if(!dimensions.width||!dimensions.height)throw new Error('Image has no actual dimensions');
        Object.assign(out,{path,pixelWidth:dimensions.width,pixelHeight:dimensions.height});
      }
      elements.push(out);
    }
    // Icons take their recorded place in the drawing order, so they sit and group with their neighbours.
    // Each order was recorded against the scene's own elements, so earlier insertions shift later ones by one.
    for(const [n,icon] of (structure.icons??[]).filter(i=>i.slide===s.id).sort((a,b)=>a.order-b.order).entries()){const {slide:_,order,...rest}=icon;elements.splice(Math.min(order+n,elements.length),0,{type:'icon',...rest});}
    const chosen=native&&(structure.layouts??[]).find(l=>l.slide===s.id);
    slides.push({id:s.id,...(chosen?{layout:chosen.layout,placeholders:chosen.placeholders,...(chosen.pictures?{pictures:chosen.pictures}:{})}:{}),elements,...(s.notes?{notes:s.notes}:{}),groups:structure.groups.filter(g=>g.slide===s.id).map(({id,members})=>({id,members})),connectors:structure.connectors.filter(c=>c.slide===s.id).map(({id,from,to})=>({id,from,to}))});
  }
  const iconLibrary=await checkIcons(structure,brand),heading=sl.typography.title;
  // Without a template, the generated layout gets a title placeholder set in the brand's own title box and style.
  const plan={title:scene.title,...(!native?{titleStyle:{...sl.titleBox,fontSize:heading.size,bold:Boolean(heading.bold),color:hex(brand.design.colors[heading.colorRole]),font:brand.design.fontFamily}}:{}),layoutPart:native?.layoutPart??'ppt/slideLayouts/slideLayout1.xml',...(!native?{canvasBackground:hex('background')}:{}),...(iconLibrary?{iconLibrary}:{}),font:brand.design.fontFamily,...(scene.slides.some(s=>s.elements.some(e=>e.code))?{codeFont:theme.codeFont}:{}),shapeInset:sl.spacing?.inset??16,slides};
  const dir=await temporaryFolder('harness-native-');
  try {
    // The deck is written and read back in this private folder. It takes its output name only once it reads back, so a failed render leaves nothing there.
    const planFile=join(dir,'plan.json'),built=join(dir,'deck.pptx'),target=resolve(output);await writeFile(planFile,JSON.stringify(plan),{flag:'wx',mode:0o600});
    let template=native?.path;
    if(!template){
      // Only the empty package comes from PptxGenJS. All composition geometry,
      // tables, groups and connections go through the same native writer.
      const {default:PptxGenJS}=await import('pptxgenjs'),pptx=new PptxGenJS();
      pptx.defineLayout({name:'NEUTRAL',width:scene.canvas.width/72,height:scene.canvas.height/72});pptx.layout='NEUTRAL';pptx.title=scene.title;
      pptx.addSlide().addNotes('');template=join(dir,'neutral.pptx');
      await writeFile(template,await pptx.write({outputType:'nodebuffer'}));
    }
    const {stdout}=await python('./pptx-native.py',['emit',resolve(template),planFile,built],{timeout:120000,maxBuffer:16*1024*1024});
    const emitted=JSON.parse(stdout),inventory=await pptxTool('inspect',[built]);
    // An existing file is never replaced. A copy that stops part way is removed; one that found a file already there leaves it alone.
    try{await copyFile(built,target,constants.COPYFILE_EXCL);}
    catch(error){if(error.code==='EEXIST')throw new Error(`${target} already exists; choose a new output file`);await rm(target,{force:true}).catch(()=>{});throw error;}
    return {output:target,slides:emitted.slides,sha256:inventory.sha256,editable:true,status:'unreviewed draft',emitter:native?'native template':'generated deck; the brand contract has no native template',layoutPart:emitted.layoutPart,titlePlaceholder:emitted.titlePlaceholder,removedTemplateParts:emitted.removedTemplateParts,icons:emitted.report.flatMap(r=>r.icons),native:emitted.report};
  } finally{await dropTemporary(dir);}
}

// The template's layouts as its own parts describe them, with each placeholder's box and type style.
async function readLayouts(native) {
  return JSON.parse((await python('./pptx-native.py',['layouts',resolve(native.path),native.layoutPart],{timeout:60000,maxBuffer:4*1024*1024})).stdout);
}

// The template's layouts by name, with the placeholders a composition can fill.
export async function templateLayouts(brand) {
  if(!brand)throw new Error('Provide --brand brand-contract.json');
  validateBrandContract(brand,{medium:'slides'});await checkBrandSources(brand);
  const native=brand.design.nativeTemplate;
  if(!native)return {default:'Content',layouts:[{name:'Cover',title:true,subtitles:2,pictures:0},{name:'Section',title:true,subtitles:1,pictures:0},{name:'Closing',title:true,subtitles:0,pictures:0}],use:'Neutral layouts use editable text with the contract typography and geometry.'};
  const found=await readLayouts(native);
  return {default:found.default,layouts:found.layouts.map(l=>({name:l.name,title:Boolean(l.title),subtitles:l.subtitles.length,pictures:l.pictures,canvas:l.default,...(l.subtitled?{subtitled:true}:{})})),use:'A content slide that sets a subtitle moves to the layout marked subtitled, and keeps its canvas. A slide on the default layout has a canvas. A slide that names another layout fills its title and up to that many subtitle lines, and has no canvas. A layout with pictures has a slot for a photo: give the slide picture:{src,alt} and it is cropped to fill the slot. Left unfilled the slot renders as an empty panel, so without a picture prefer layouts with pictures: 0. A layout with title: false shows no title.'};
}

// Catch a misspelled or overfilled template layout at compile, not at render. Returns what the template will not show, or
// not hold at its own size, as findings: a title on a layout that has none, and words too long for their placeholder.
export async function checkLayouts(structure,brand,{scene,fonts}={}) {
  const wanted=structure.layouts??[];if(!wanted.length)return [];
  const {layouts}=await templateLayouts(brand),tidy=name=>String(name).replace(/\s+/g,' ').trim();
  const wrong=[];
  for(const w of wanted) {
    if(w.layout==='@subtitled'){if(brand.design.nativeTemplate&&!layouts.some(l=>l.subtitled))wrong.push(`${w.slide}: the template has no layout with a title, a subtitle line and an open canvas; remove the subtitle`);continue;}
    const match=layouts.find(l=>tidy(l.name)===tidy(w.layout));
    if(!match)wrong.push(`${w.slide}: the template has no layout named ${w.layout}. Available: ${layouts.map(l=>l.name).join(', ')}`);
    else if(w.placeholders.length>match.subtitles)wrong.push(`${w.slide}: layout ${match.name} has ${match.subtitles} subtitle placeholders; remove the extra text`);
    else if((w.pictures?.length??0)>match.pictures)wrong.push(`${w.slide}: layout ${match.name} has no picture slot; remove the picture or choose a layout listed with pictures: 1`);
  }
  if(wrong.length)throw new Error(wrong.join('\n'));
  const native=brand.design.nativeTemplate;if(!native||!scene)return [];
  const read=(await readLayouts(native)).layouts,notes=[],items=[];
  for(const w of wanted) {
    const layout=read.find(l=>w.layout==='@subtitled'?l.subtitled:tidy(l.name)===tidy(w.layout)),slide=scene.slides.find(s=>s.id===w.slide),say=id=>slide.elements.find(e=>e.id===id)?.text;
    const put=(object,label,box)=>{const text=say(object);if(text&&box)items.push({slide:w.slide,object,label,text,box});};
    // A content slide's title is measured against the contract's title box, like every other content slide.
    if(w.layout!=='@subtitled') {
      const title=slide.elements.find(e=>e.role==='title');
      if(layout.title)put(title.id,'title',layout.titleBox);
      else notes.push({slide:w.slide,object:title.id,code:'title-not-shown',detail:`The template layout ${layout.name} has no title, so "${slide.title}" does not show on this slide; it stays as the slide's name. That suits a logo slide. If readers need the words, choose a layout listed with title: true.`});
    }
    w.placeholders.forEach((id,i)=>put(id,id.endsWith('_detail')?'detail line':'subtitle',layout.subtitleBoxes[i]));
  }
  return [...notes,...items.length?await (await import('./compose.mjs')).placeholderFit(brand,items,{fonts}):[]];
}
