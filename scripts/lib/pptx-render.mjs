import {readFile,writeFile,rm} from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {exec, python, mapLimit,temporaryFolder,dropTemporary} from './common.mjs';
import { validateScene, themeFor, color, shapeKinds, textRuns } from './scene.mjs';
import { pptxTool } from './presentation-tools.mjs';
import { chartFormats } from './chart-preview.mjs';
import { alignOf, rightToLeft } from './text-metrics.mjs';

export async function renderPptxScene(scene,output,{base=process.cwd(),brand}={}) {
  validateScene(scene); if(scene.mode!=='new')throw new Error('Rebuilding a PPTX from a scene can lose source parts. Use guarded patches or template composition for existing decks.');
  const {default:PptxGenJS}=await import('pptxgenjs');
  const pptx=new PptxGenJS(),t=themeFor(scene),hex=v=>color(v,t).slice(1);
  pptx.defineLayout({name:'SCENE',width:scene.canvas.width/72,height:scene.canvas.height/72});pptx.layout='SCENE';
  pptx.title=scene.title;pptx.author='Harness Slides';pptx.subject='Editable scene';pptx.lang='en-US';
  for(const s of scene.slides) {
    const slide=pptx.addSlide();slide.background={color:hex('background')};
    if(s.notes)slide.addNotes(s.notes);
    for(const e of s.elements) {
      const box={x:e.x/72,y:e.y/72,w:e.width/72,h:e.height/72,objectName:e.id};
      const style={fontFace:t.font,fontSize:e.fontSize??(e.role==='title'?t.titleSize:t.bodySize),color:hex(e.color??'text'),bold:e.bold??false,...(e.strike?{strike:'sngStrike'}:{}),align:alignOf(e),...(rightToLeft(e.text)?{rtlMode:true}:{}),margin:3.6,lineSpacingMultiple:1.25,paraSpaceBefore:0,paraSpaceAfter:0,breakLine:false,...(e.href?{hyperlink:{url:e.href}}:{}),vertAnchor:'ctr',...(e.fill?{fill:{color:hex(e.fill)}}:{})};
      // Text with code is one box of runs, the code runs in the code font. Lines are split here, because PptxGenJS ends
      // a paragraph after every piece of a run it splits at a line break, not only the last.
      const words=e.code?(()=>{const lines=[[]];for(const r of textRuns(e))r.text.split('\n').forEach((piece,i)=>{if(i)lines.push([]);if(piece)lines.at(-1).push({text:piece,options:r.code?{fontFace:t.codeFont}:{}});});
        return lines.flatMap((line,i)=>{const runs=line.length?line:[{text:'',options:{}}];if(i<lines.length-1)runs.at(-1).options={...runs.at(-1).options,breakLine:true};return runs;});})():e.text;
      if(e.type==='text')slide.addText(words,{...box,...style});
      else if(e.type==='shape') {
        slide.addShape(shapeKinds[e.shape??'rect'][0],{...box,fill:e.fill?{color:hex(e.fill)}:{color:hex('background'),transparency:100},line:e.stroke?{color:hex(e.stroke),width:e.strokeWeight??1.5,...(e.dash?{dashType:e.dash==='dot'?'sysDot':'dash'}:{})}:{transparency:100}});
        // The label is a separate box here; keep it inside the preset's own text area so it cannot spill past the outline.
        if(e.text){const [,,,fx,fy]=shapeKinds[e.shape??'rect'];slide.addText(words,{...box,x:box.x+box.w*(1-fx)/2,y:box.y+box.h*(1-fy)/2,w:box.w*fx,h:box.h*fy,...style,objectName:`${e.id}_text`});}
      } else if(e.type==='line')slide.addShape(pptx.ShapeType.line,{...box,flipH:e.flipH??false,flipV:e.flipV??false,line:{color:hex(e.color??'accent'),width:e.weight??2,...(e.dash?{dashType:e.dash==='dot'?'sysDot':'dash'}:{}),...(e.arrow?{endArrowType:'triangle'}:{})}});
      else if(e.type==='table')slide.addTable(e.rows.map((row,i)=>row.map(text=>({text,options:{...(rightToLeft(text)?{align:'right',rtlMode:true}:{}),bold:i===0,color:hex(i===0?(e.headerColor??e.color??'text'):(e.color??'text')),fill:hex(i===0?(e.headerFill??'muted'):(e.bodyFill??'background'))}}))),{...box,...style,margin:e.padding??3.6,valign:'middle',border:{pt:0.5,color:'CCCCCC'},fill:hex('background'),autoPage:false,rowH:e.height/e.rows.length/72,colW:(e.columnWidths??e.rows[0].map(()=>e.width/e.rows[0].length)).map(v=>v/72)});
      else if(e.type==='image') {
        if(/^https?:/.test(e.src))throw new Error('Download authorized images to the workspace before PPTX rendering; no remote fetch during build');
        const path=resolve(base,e.src),imageBytes=await readFile(path);if(imageBytes.length>20*1024*1024)throw new Error('Image exceeds the supported size');const {imageSize}=await import('image-size'),dimensions=imageSize(imageBytes);if(!dimensions.width||!dimensions.height)throw new Error('Image has no actual dimensions');
        slide.addImage({...box,w:dimensions.width/72,h:dimensions.height/72,path,altText:e.alt,sizing:{type:e.fit??'contain',w:box.w,h:box.h}});
      } else {
        const kind=({bar:pptx.ChartType.bar,line:pptx.ChartType.line,pie:pptx.ChartType.pie})[e.chartType];
        const formats=chartFormats(e),pie=e.chartType==='pie',palette=e.colors?e.colors.map(hex):[hex('accent'),'777777','AAAAAA'];
        // PptxGenJS gives a lone series one color per bar when it has several, and picks at random when it has too few.
        const colors=Array.from({length:pie?e.series[0].values.length:e.series.length},(_,i)=>palette[i%palette.length]);
        // A pie has no legend, so each slice is labelled with its name and share, outside the slice in the text color, with room kept around the pie.
        const labels=pie?{layout:{x:.25,y:.2,w:.5,h:.65},showLabel:true,showPercent:true,showValue:false,showLeaderLines:true,dataLabelFormatCode:formats.percent,dataLabelPosition:'outEnd',dataBorder:{pt:1.5,color:hex('background')},dataLabelFontFace:t.font,dataLabelFontSize:e.labelSize??14,dataLabelColor:hex('text')}
          :{showValue:true,dataLabelFormatCode:formats.value,valAxisLabelFormatCode:formats.axis};
        slide.addChart(kind,structuredClone(e.series),{...box,showTitle:Boolean(e.title),...(e.title?{title:e.title,titleFontFace:t.font,titleFontSize:e.labelSize??14}:{}),...(e.units?{showValAxisTitle:true,valAxisTitle:e.units,valAxisTitleFontFace:t.font,valAxisTitleFontSize:e.labelSize??14}:{}),showLegend:e.series.length>1,catAxisLabelFontFace:t.font,valAxisLabelFontFace:t.font,catAxisLabelFontSize:e.labelSize??14,valAxisLabelFontSize:e.labelSize??14,...labels,...(e.chartType==='bar'?barAxis(e.series.flatMap(s=>s.values)):{}),varyColors:false,chartColors:colors});
      }
    }
  }
  let bytes=await pptx.write({outputType:'nodebuffer'});
  // Runs of text with code each get their own paragraph properties from PptxGenJS; a paragraph may hold only one.
  if(scene.slides.some(s=>s.elements.some(e=>e.code)))bytes=await oneParagraphProperties(bytes);
  // Each slide's title fills a real title placeholder: the text with that role, or else the one that repeats the slide's title. Without a template the deck's one layout gets that placeholder too.
  const words=s=>s.elements.filter(e=>e.type==='text'),titles=scene.slides.map(s=>words(s).find(e=>e.role==='title')??words(s).find(e=>e.text===s.title)).filter(Boolean),[first]=titles,templated=Boolean(brand?.design?.nativeTemplate);
  bytes=await finished(bytes,{title:scene.title,titles:titles.map(e=>e.id),...(first&&!templated?{style:{x:first.x,y:first.y,width:first.width,height:first.height,fontSize:first.fontSize??t.titleSize,bold:first.bold??false,color:hex(first.color??'text'),font:t.font,anchor:'ctr',align:{left:'l',center:'ctr',right:'r'}[alignOf(first)]}}:{})});
  if(brand){
    const {checkBrandSources,validateBrandContract}=await import('./brand-contract.mjs');
    validateBrandContract(brand,{medium:'slides'});await checkBrandSources(brand);
    if(!brand.design.nativeTemplate)await writeFile(output,bytes,{flag:'wx',mode:0o600});
    else {
    const native=brand.design.nativeTemplate,layout=Number(native?.layoutPart?.match(/slideLayout(\d+)\.xml$/)?.[1]);
    if(!native?.path||!layout)throw new Error('Brand rendering requires the measured native template and layout');
    if(Math.abs(brand.design.slides.canvas.width-scene.canvas.width)>1||Math.abs(brand.design.slides.canvas.height-scene.canvas.height)>1)throw new Error('Scene and brand canvas differ');
    const dir=await temporaryFolder('brand-native-content-');
    try{const content=join(dir,'content.pptx');await writeFile(content,bytes,{flag:'wx',mode:0o600});await composePptx({root:native.path,sources:[{name:'content',file:content}],slides:scene.slides.map((_,i)=>({source:'content',number:i+1,layout})),output,deckTitle:scene.title});}finally{await dropTemporary(dir);}
    }
  }else await writeFile(output,bytes,{flag:'wx',mode:0o600});
  // This call created the file, so one that cannot be read back is removed rather than left under the output name.
  const inventory=await pptxTool('inspect',[output]).catch(async error=>{await rm(output,{force:true}).catch(()=>{});throw error;});
  return {output,slides:inventory.slides.length,sha256:inventory.sha256,editable:true,status:'unreviewed draft',inventory};
}

// Where a bar chart's value axis starts: at zero, or far enough below the lowest bar for its label, in steps that meet zero.
function barAxis(values) {
  const low=Math.min(0,...values),span=Math.max(0,...values)-low;if(!low)return {valAxisMinVal:0};
  const tenth=10**Math.floor(Math.log10(span/5)),exact=v=>Number(v.toPrecision(12)),step=exact([1,2,5,10].map(n=>n*tenth).find(n=>n>=span/5));
  return {valAxisMinVal:exact(Math.floor((low-span*.1)/step)*step),valAxisMajorUnit:step};
}

// Native titles, the deck's own document properties and the Harness Slides mark, on a deck built from a scene.
async function finished(bytes,options) {
  const dir=await temporaryFolder('harness-finish-');
  try{
    const from=join(dir,'plain.pptx'),to=join(dir,'finished.pptx'),file=join(dir,'options.json');await writeFile(from,bytes,{flag:'wx',mode:0o600});await writeFile(file,JSON.stringify(options),{flag:'wx',mode:0o600});
    await python('./pptx_finish.py',[from,to,file],{timeout:60000,maxBuffer:4*1024*1024});
    return await readFile(to);
  }finally{await dropTemporary(dir);}
}

// The Harness Slides mark (pptx_mark.py, its one definition) on a deck this module builds. An edit of an existing deck never calls this.
async function marked(bytes) {
  const dir=await temporaryFolder('harness-mark-');
  try{
    const from=join(dir,'unmarked.pptx'),to=join(dir,'marked.pptx');await writeFile(from,bytes,{flag:'wx',mode:0o600});
    await python('./pptx_mark.py',[from,to],{timeout:60000,maxBuffer:4*1024*1024});
    return await readFile(to);
  }finally{await dropTemporary(dir);}
}

async function oneParagraphProperties(bytes) {
  const dir=await temporaryFolder('harness-paragraphs-');
  try{
    const from=join(dir,'runs.pptx'),to=join(dir,'fixed.pptx');await writeFile(from,bytes,{flag:'wx',mode:0o600});
    await python('./pptx-paragraphs.py',[from,to],{timeout:60000,maxBuffer:4*1024*1024});
    return await readFile(to);
  }finally{await dropTemporary(dir);}
}

// Reuse native slide XML, charts and related parts from explicit source templates.
export async function composePptx({root,sources,slides,output,deckTitle}) {
  if(!Array.isArray(sources)||!sources.length||!Array.isArray(slides)||!slides.length)throw new Error('Composition requires sources and selected slides');
  if([root,...sources.map(s=>s.file)].some(f=>resolve(f)===resolve(output)))throw new Error('Output must differ from every source');
  // Normalize XML BOMs in private copies for the strict parser. Native artwork
  // bytes stay unchanged; original templates are never rewritten.
  const dir=await temporaryFolder('harness-compose-');let normalizations;
  async function copy(file,name){const target=join(dir,name+'.pptx');const {stdout}=await exec('python3',['-B',fileURLToPath(new URL('./pptx-normalize.py',import.meta.url)),resolve(file),target],{timeout:60000,maxBuffer:4*1024*1024});return {target,normalization:{source:file,...JSON.parse(stdout)}};}
  try{
    const module=await import('pptx-automizer'),Automizer=module.Automizer??module.default?.default??module.default;
    const a=new Automizer({removeExistingSlides:true,autoImportSlideMasters:true,cleanup:false});
    // The copies are independent, so they run a few at a time. Sources up to the first misnamed one are copied, and a
    // failed copy is reported before a later name, as when they ran one after another.
    const names=new Set(),valid=sources.findIndex(s=>{if(!/^[\w-]+$/.test(s.name)||names.has(s.name))return true;names.add(s.name);return false;});
    const copies=await mapLimit([[root,'root'],...sources.slice(0,valid<0?sources.length:valid).map((s,i)=>[s.file,'source-'+i])],4,([file,name])=>copy(file,name));
    if(valid>=0)throw new Error('Unique source names required');
    normalizations=copies.map(c=>c.normalization);
    a.loadRoot(copies[0].target);
    for(const [i,s] of sources.entries())a.load(copies[i+1].target,s.name);
    for(const s of slides){if(!names.has(s.source)||!Number.isInteger(s.number)||s.number<1)throw new Error('Select source and one-based slide number');if(s.layout!==undefined&&(!Number.isInteger(s.layout)||s.layout<1))throw new Error('Native layout must be a positive index');a.addSlide(s.source,s.number,slide=>{if(s.layout)slide.useSlideLayout(s.layout);});}
    a.outputDir=dir+'/';await a.write('composed.pptx');await exec('python3',['-B',fileURLToPath(new URL('./pptx-restore-template.py',import.meta.url)),resolve(root),join(dir,'composed.pptx'),join(dir,'retained.pptx')],{timeout:60000});const inventory=await pptxTool('inspect',[join(dir,'retained.pptx')]);for(const [index,s] of slides.entries())if(s.layout&&inventory.slides[index]?.layoutPart!==`ppt/slideLayouts/slideLayout${s.layout}.xml`)throw new Error('Native layout selection was not retained');const retained=await readFile(join(dir,'retained.pptx'));await writeFile(output,await (deckTitle===undefined?marked(retained):finished(retained,{title:deckTitle})),{flag:'wx',mode:0o600});
  }finally{await dropTemporary(dir);}
  return {output,normalizations,status:'native template composition; target-rendered review required',limitations:['Animations and complex layouts require native inspection']};
}
