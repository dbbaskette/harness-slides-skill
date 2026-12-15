// What a written deck says about itself: native titles, notes, bullets, reading direction, document properties, and the
// findings for words a template's own placeholders will not show or not hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporary} from './fixtures.mjs';
import {brand,part,audit} from './native-fixtures.mjs';
import {contractRevision,neutralBrandContract} from '../scripts/lib/brand-contract.mjs';
import {hash} from '../scripts/lib/common.mjs';
import {compileComposition} from '../scripts/lib/compose.mjs';
import {compileCompositionFile} from '../scripts/lib/compose-file.mjs';
import {screenComposition} from '../scripts/lib/compose-preview.mjs';
import {emitNativePptx} from '../scripts/lib/pptx-native.mjs';
import {renderPptxScene} from '../scripts/lib/pptx-render.mjs';

const exec=promisify(execFile);
const shape=(xml,name)=>xml.match(new RegExp(`<p:sp>(?:(?!</p:sp>).)*name="${name}".*?</p:sp>`,'s'))?.[0]??'';
const text=(id,words,extra={})=>({type:'text',id,text:words,...extra});
const deck=(canvas,extra={})=>({version:1,title:'Harbour <plan> & budget',slides:[{id:'body_slide',title:'Crews arrive before the tide',sources:['brief:test'],canvas,...extra}]});

// Rewrite parts of a package: edit is {part: [[old,new],...]}, drop a list of name patterns, add {part: text}.
async function rewrite(source,output,change) {
  await exec('python3',['-c',`import sys,zipfile,json,re
src,dst,c=sys.argv[1],sys.argv[2],json.loads(sys.argv[3])
with zipfile.ZipFile(src) as a, zipfile.ZipFile(dst,'x') as b:
    for i in a.infolist():
        if any(re.search(p,i.filename) for p in c.get('drop',[])): continue
        d=a.read(i)
        for old,new in c.get('edit',{}).get(i.filename,[]):
            d,n=re.subn(old,lambda m:new,d.decode(),flags=re.S);d=d.encode()
            if not n: raise SystemExit('nothing to replace: '+old)
        b.writestr(i.filename,d)
    for name,value in c.get('add',{}).items(): b.writestr(name,value)`,source,output,JSON.stringify(change)]);
  return output;
}
async function rebrand(c,path) {
  const sha256=hash(await readFile(path)),out=structuredClone(c);out.sources=[{path,sha256}];Object.assign(out.design.nativeTemplate,{path,sha256});out.revision=contractRevision(out);return out;
}
// The fixture brand with two more layouts: Cover, whose title takes its size from the layout and its subtitle from the master, and Logo, with no title.
async function layouts(dir) {
  const c=await brand(dir),source=c.design.nativeTemplate.path,base=await part(source,'ppt/slideLayouts/slideLayout1.xml'),rels=await part(source,'ppt/slideLayouts/_rels/slideLayout1.xml.rels');
  const bare=base.replace(/<p:sp>.*<\/p:sp>/s,''),kind='application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout';
  const ph=(tag,y,height,size)=>`<p:sp><p:nvSpPr><p:cNvPr id="${y}" name="holder"/><p:cNvSpPr/><p:nvPr><p:ph ${tag}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="${y*12700}"/><a:ext cx="5080000" cy="${height*12700}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle>${size?`<a:lvl1pPr algn="l"><a:defRPr sz="${size}"/></a:lvl1pPr>`:''}</a:lstStyle><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  const named=(name,shapes)=>bare.replace(/<p:cSld[^>]*>/,`<p:cSld name="${name}">`).replace('</p:spTree>',shapes+'</p:spTree>');
  return rebrand(c,await rewrite(source,join(dir,'layouts.pptx'),{add:{'ppt/slideLayouts/slideLayout2.xml':named('Cover',ph('type="ctrTitle"',100,100,4000)+ph('type="subTitle" idx="1"',220,60)),'ppt/slideLayouts/_rels/slideLayout2.xml.rels':rels,
    'ppt/slideLayouts/slideLayout3.xml':named('Logo',''),'ppt/slideLayouts/_rels/slideLayout3.xml.rels':rels},
    edit:{'ppt/slideMasters/slideMaster1.xml':[['</p:sldLayoutIdLst>','<p:sldLayoutId id="2147483900" r:id="rId77"/><p:sldLayoutId id="2147483901" r:id="rId78"/></p:sldLayoutIdLst>']],
      'ppt/slideMasters/_rels/slideMaster1.xml.rels':[['</Relationships>',`<Relationship Id="rId77" Type="${rel}" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId78" Type="${rel}" Target="../slideLayouts/slideLayout3.xml"/></Relationships>`]],
      '\[Content_Types].xml':[['</Types>',`<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="${kind}"/><Override PartName="/ppt/slideLayouts/slideLayout3.xml" ContentType="${kind}"/></Types>`]]}}));
}

test('words too long for a template placeholder, and a title its layout does not show, are findings and not refusals',async t=>{
  const dir=await temporary(t),b=await layouts(dir),file=join(dir,'composition.json'),brandFile=join(dir,'brand.json'),output=join(dir,'build');
  const slide=(id,title,layout,subtitle)=>({id,title,layout,...(subtitle?{subtitle}:{}),sources:['brief:test']});
  await writeFile(brandFile,JSON.stringify(b));await writeFile(file,JSON.stringify({version:1,title:'Deck',slides:[
    slide('short_cover','Harbour plan','Cover','Spring'),
    slide('long_cover','The harbour plan moves every crew to the early tide and keeps the pier open all summer','Cover','Spring'),
    slide('long_line','Harbour plan','Cover','A subtitle that runs on well past the two lines of room which this small placeholder has to offer anyone'),
    slide('wide_word','Harbourmasterscertificationprogramme','Cover'),
    slide('logo_slide','Thank you for reading','Logo')]}));
  const result=await compileCompositionFile({file,brand:brandFile,output}),load=async name=>JSON.parse(await readFile(join(output,name),'utf8'));
  assert.equal(result.placeholders.length,4);
  const scene=await load('scene.json'),structure=await load('structure.json'),findings=(await screenComposition({scene,structure})).filter(f=>['measured-text-overflow','title-not-shown','content-collision'].includes(f.code));
  assert.deepEqual(findings.map(f=>[f.slide,f.object,f.code,f.severity]).sort(),[['logo_slide','logo_slide_title','title-not-shown','warn'],['long_cover','long_cover_title','measured-text-overflow','warn'],
    ['long_line','long_line_subtitle','measured-text-overflow','warn'],['wide_word','wide_word_title','measured-text-overflow','warn']]);
  assert.match(findings.find(f=>f.slide==='long_cover').detail,/title needs [\d.]+pt of height but the template's placeholder \(400 by 100pt at 40pt\)/);
  // The subtitle's size comes from the master's body style.
  assert.match(findings.find(f=>f.slide==='long_line').detail,/at 32pt/);
  assert.match(findings.find(f=>f.code==='title-not-shown').detail,/Logo has no title, so "Thank you for reading" does not show/);
  const emitted=join(dir,'deck.pptx');await emitNativePptx({scene,structure,brand:b,output:emitted,base:dir});
  assert.match(await part(emitted,'ppt/slides/harnessSlide5.xml'),/<p:cSld name="Thank you for reading">/);assert.match(await part(emitted,'ppt/slides/harnessSlide1.xml'),/<p:cSld>/);
});

test('a generated deck has real title placeholders that take their place and style from its layout',async t=>{
  const dir=await temporary(t),c=await neutralBrandContract(),output=join(dir,'deck.pptx'),comp=deck(text('one_text','Words'));
  comp.slides.push({...structuredClone(comp.slides[0]),id:'lined_slide',subtitle:'Part one',canvas:text('two_text','Words')});
  const {scene,structure}=await compileComposition(comp,c);scene.slides.push({...structuredClone(scene.slides[0]),id:'moved_slide',elements:[{...scene.slides[0].elements[0],id:'moved_title',fontSize:20}]});
  const result=await emitNativePptx({scene,structure,brand:c,output,base:dir}),box=c.design.slides.titleBox,frame=`<a:off x="${box.x*12700}" y="${box.y*12700}"/><a:ext cx="${box.width*12700}" cy="${box.height*12700}"/>`;
  assert.equal(result.titlePlaceholder,'title');assert.deepEqual(await audit(output),[]);
  for(const name of ['slideLayouts/slideLayout1','slideMasters/slideMaster1']) {
    const xml=await part(output,`ppt/${name}.xml`);assert.ok(xml.includes(frame),name);assert.match(xml,/<p:ph type="title"\/>/);assert.match(xml,new RegExp(`<a:defRPr sz="${c.design.slides.typography.title.size*100}" b="1">`));
  }
  assert.match(shape(await part(output,'ppt/slides/harnessSlide1.xml'),'body_slide_title'),/<p:ph type="title"\/><\/p:nvPr><\/p:nvSpPr><p:spPr\/><p:txBody><a:bodyPr\/><a:lstStyle\/><a:p><a:r><a:rPr lang="en-US" dirty="0"\/><a:t>Crews arrive/);
  // A title above a subtitle has a shorter box, and one set in another size says its own style.
  assert.match(shape(await part(output,'ppt/slides/harnessSlide2.xml'),'lined_slide_title'),/<p:ph type="title"\/><\/p:nvPr><\/p:nvSpPr><p:spPr><a:xfrm>.*<a:bodyPr\/>/s);
  assert.match(shape(await part(output,'ppt/slides/harnessSlide3.xml'),'moved_title'),/<p:ph type="title"\/>.*sz="2000"/s);
});

test('the scene renderer writes real titles that keep every part of their look',async t=>{
  const dir=await temporary(t),b=await brand(dir),title=(id,extra={})=>({id,type:'text',x:48,y:28,width:700,height:60,text:'Crews arrive before the tide',fontSize:30,...extra});
  const scene={version:2,title:'Harbour <plan> & budget',mode:'new',canvas:{width:960,height:540},slides:[
    {id:'role_slide',title:'Another wording',sources:['brief:test'],elements:[title('role_title',{role:'title',bold:true}),{...title('role_body'),y:200,text:'Body'}]},
    {id:'same_slide',title:'Crews arrive before the tide',sources:['brief:test'],elements:[title('same_title'),{...title('same_body'),y:200,text:'Body'}]}]};
  const plain=join(dir,'plain.pptx'),branded=join(dir,'branded.pptx');await renderPptxScene(scene,plain);await renderPptxScene(scene,branded,{brand:b});
  for(const file of [plain,branded]) {
    const all=(await Promise.all((await exec('unzip',['-Z1',file])).stdout.trim().split('\n').filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).map(n=>part(file,n)))).join('');
    assert.equal(all.match(/<p:ph type="title"\/>/g).length,2,file);assert.deepEqual(await audit(file),[]);
    for(const [name,bold] of [['role_title',1],['same_title',0]]) {
      const xml=shape(all,name);assert.match(xml,/<p:ph type="title"\/>/,name);assert.match(xml,/<a:off x="609600" y="355600"\/><a:ext cx="8890000" cy="762000"\/>/);
      // Nothing is left to a template's title style: not its weight, case, spacing, line, shrinking or paragraph gaps.
      const run=xml.match(/<a:rPr [^>]*>/)[0];for(const said of [`b="${bold}"`,'i="0"','u="none"','cap="none"','spc="0"','sz="3000"'])assert.ok(run.includes(said),`${name} ${said}`);
      assert.match(xml,/<a:noAutofit\/>/);assert.match(xml,/<a:spcBef><a:spcPts val="0"\/><\/a:spcBef>/);assert.match(xml,/<a:ln><a:noFill\/><\/a:ln>/);
    }
    assert.doesNotMatch(shape(all,'role_body'),/<p:ph/);
  }
  assert.match(await part(plain,'ppt/slideLayouts/slideLayout1.xml'),/<p:ph type="title"\/>/);
});

test('the document properties describe the deck and not its template',async t=>{
  const dir=await temporary(t),c=await brand(dir),old=c.design.nativeTemplate.path;
  const c2=await rebrand(c,await rewrite(old,join(dir,'owned.pptx'),{edit:{'docProps/core.xml':[['<dc:title>.*?</dc:title>','<dc:title>Corporate master</dc:title><dc:subject>Old subject</dc:subject>'],['<dc:creator>.*?</dc:creator>','<dc:creator>Template Author</dc:creator>']],
    'docProps/app.xml':[['<Slides>.*?</Slides>','<Company>Template Studio</Company><Slides>99</Slides>']],'_rels/.rels':[['</Relationships>','<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>']]},add:{'docProps/thumbnail.jpeg':'picture of the template'}}));
  const compiled=await compileComposition(deck(text('one_text','Words')),c2),native=join(dir,'native.pptx'),scene=join(dir,'scene.pptx');
  await emitNativePptx({...compiled,brand:c2,output:native,base:dir});await renderPptxScene(compiled.scene,scene,{brand:c2});
  for(const file of [native,scene]) {
    const core=await part(file,'docProps/core.xml'),app=await part(file,'docProps/app.xml'),list=(await exec('unzip',['-Z1',file])).stdout;
    assert.match(core,/<dc:title>Harbour &lt;plan&gt; &amp; budget<\/dc:title>/,file);assert.match(core,/<dc:creator>Harness Slides<\/dc:creator>/);assert.match(core,/Harness Slides<\/cp:keywords>/);
    assert.doesNotMatch(core+app,/Corporate master|Template Author|Old subject|Template Studio|99/);assert.match(app,/<Slides>1<\/Slides>/);
    assert.doesNotMatch(list,/thumbnail/);assert.deepEqual(await audit(file),[]);
  }
});

test('a template without a notes master still gets speaker notes, on a plain notes master with the template theme',async t=>{
  const dir=await temporary(t),c=await brand(dir),old=c.design.nativeTemplate.path;
  const c2=await rebrand(c,await rewrite(old,join(dir,'no-notes.pptx'),{drop:['^ppt/notesMasters/','^ppt/notesSlides/','^ppt/slides/'],edit:{'ppt/presentation.xml':[['<p:notesMasterIdLst>.*?</p:notesMasterIdLst>',''],['<p:sldIdLst>.*?</p:sldIdLst>','']],
    'ppt/_rels/presentation.xml.rels':[['<Relationship [^>]*(?:notesMaster|/slide")[^>]*>','']],'\[Content_Types].xml':[['<Override PartName="/ppt/(?:notes[^>]*|slides/[^>]*)>','']]}}));
  const output=join(dir,'deck.pptx');await emitNativePptx({...await compileComposition(deck(text('one_text','Words'),{notes:'Name the tide\nand the crew'}),c2),brand:c2,output,base:dir});
  assert.deepEqual(await audit(output),[]);
  const presentation=await part(output,'ppt/presentation.xml'),rels=await part(output,'ppt/_rels/presentation.xml.rels'),id=presentation.match(/<\/p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="(rId\d+)"\/><\/p:notesMasterIdLst><p:sldIdLst>/)?.[1];
  assert.ok(id);assert.match(rels,new RegExp(`Id="${id}" Type="[^"]*/notesMaster" Target="notesMasters/notesMaster1.xml"`));
  assert.match(await part(output,'ppt/notesSlides/harnessNotes1.xml'),/Name the tide/);assert.match(await part(output,'ppt/notesSlides/_rels/harnessNotes1.xml.rels'),/notesMasters\/notesMaster1\.xml/);
  // The notes master has a theme part of its own, as PowerPoint requires, with the same content as the slide master's.
  const theme=(await part(output,'ppt/notesMasters/_rels/notesMaster1.xml.rels')).match(/Target="\.\.\/(theme\/theme\d+\.xml)"/)[1],own=(await part(output,'ppt/slideMasters/_rels/slideMaster1.xml.rels')).match(/Target="\.\.\/(theme\/theme\d+\.xml)"/)[1];
  assert.notEqual(theme,own);assert.equal(await part(output,`ppt/${theme}`),await part(output,`ppt/${own}`));
});

test('a line typed with a leading bullet becomes a native bullet with a hanging indent, and a dash stays as typed',async t=>{
  const dir=await temporary(t),c=await brand(dir),output=join(dir,'deck.pptx');
  const comp=deck({type:'stack',direction:'column',children:[text('list_text','• First `mono` point\n- Dash\n•No space\nA • inside'),{type:'table',id:'list_table',rows:[['Head','B'],['• Cell point','Plain']]}]});
  await emitNativePptx({...await compileComposition(comp,c),brand:c,output,base:dir});
  const xml=await part(output,'ppt/slides/harnessSlide1.xml'),lines=shape(xml,'list_text').match(/<a:p>.*?<\/a:p>/gs);
  assert.match(lines[0],/<a:pPr marL="228600" indent="-228600" algn="l">.*<a:buFont typeface="Arial"\/><a:buChar char="•"\/><\/a:pPr>/);assert.match(lines[0],/<a:t>First <\/a:t>.*<a:t>mono<\/a:t>/);
  for(const line of lines.slice(1)){assert.match(line,/marL="0" indent="0".*<a:buNone\/>/);assert.match(line,/<a:t>[-•A]/);}
  const cell=xml.match(/<a:tc>(?:(?!<\/a:tc>).)*Cell point.*?<\/a:tc>/s)[0];assert.match(cell,/<a:buChar char="•"\/><\/a:pPr>.*<a:t>Cell point<\/a:t>/);
});

test('right-to-left text is written as right to left, and starts at the right unless the author aligned it',async t=>{
  const dir=await temporary(t),c=await neutralBrandContract(),output=join(dir,'deck.pptx'),scene=join(dir,'scene.pptx');
  const comp=deck({type:'stack',direction:'column',children:[text('heb_text','שלום 25% (היום)!'),text('mid_text','مرحبا بالجميع',{align:'center'}),text('lat_text','Latin words'),{type:'table',id:'heb_table',rows:[['ראש','Head'],['תא','Cell']]}]},{title:'ארבעה צוותים מגיעים'});
  const compiled=await compileComposition(comp,c);await emitNativePptx({...compiled,brand:c,output,base:dir});await renderPptxScene(compiled.scene,scene);
  const xml=await part(output,'ppt/slides/harnessSlide1.xml'),other=await part(scene,'ppt/slides/slide1.xml');
  assert.match(shape(xml,'heb_text'),/algn="r" rtl="1"/);assert.match(shape(xml,'mid_text'),/algn="ctr" rtl="1"/);assert.doesNotMatch(shape(xml,'lat_text'),/rtl=/);assert.match(shape(xml,'body_slide_title'),/<a:pPr algn="r" rtl="1"\/>/);
  assert.equal(xml.match(/<a:tc>(?:(?!<\/a:tc>).)*rtl="1"/gs).length,2);
  for(const [name,side] of [['heb_text','r'],['mid_text','ctr'],['body_slide_title','r']])assert.match(shape(other,name),new RegExp(`<a:pPr\\s+rtl="1"\\s+algn="${side}"`),name);assert.doesNotMatch(shape(other,'lat_text'),/rtl="1"/);
});

test('a picture the writer cannot embed is refused at compile, with or without an output folder',async t=>{
  const dir=await temporary(t),file=join(dir,'composition.json'),output=join(dir,'build'),image=(id,src)=>({type:'image',id,src,alt:'A pier'});
  // The file name says PNG; the content is WebP.
  await writeFile(join(dir,'pier.png'),Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==','base64'));await writeFile(join(dir,'pier.svg'),'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"/>');
  await writeFile(join(dir,'real.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAC0lEQVR4nGNgQAYAAA4AAamRc7EAAAAASUVORK5CYII=','base64'));
  await writeFile(file,JSON.stringify(deck({type:'stack',direction:'row',children:[image('webp_image','pier.png'),image('svg_image','pier.svg'),image('real_image','real.png')]})));
  for(const extra of [{},{output}])await assert.rejects(()=>compileCompositionFile({file,...extra}),error=>/body_slide\/webp_image: pier\.png is not a PNG, JPEG or GIF image/.test(error.message)&&/body_slide\/svg_image: pier\.svg is not/.test(error.message)&&!/real_image/.test(error.message));
  await assert.rejects(()=>readFile(join(output,'scene.json')),/ENOENT/);
});
