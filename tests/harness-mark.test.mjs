// The Harness Slides mark: every deck a new-deck writer builds carries it once per slide, and an edit of a user's deck never adds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {temporary} from './fixtures.mjs';
import {brand,part,audit} from './native-fixtures.mjs';
import {pptxTool} from '../scripts/lib/presentation-tools.mjs';

const exec=promisify(execFile),cli=fileURLToPath(new URL('../scripts/harness-slides.mjs',import.meta.url));
const marker=fileURLToPath(new URL('../scripts/lib/pptx_mark.py',import.meta.url)),example=fileURLToPath(new URL('../examples/scene.json',import.meta.url));
const run=async(...args)=>JSON.parse((await exec(process.execPath,[cli,...args],{maxBuffer:16*1024*1024})).stdout);
const NAME='Harness Slides mark';

async function slideParts(file){
  const rels=await part(file,'ppt/_rels/presentation.xml.rels');
  return [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(m=>m[0]).filter(tag=>/Type="[^"]*\/relationships\/slide"/.test(tag)).map(tag=>{const target=tag.match(/Target="([^"]*)"/)[1];return target.startsWith('/')?target.slice(1):'ppt/'+target;});
}
const shapesNamed=(xml,name)=>[...xml.matchAll(/<p:sp>(?:(?!<\/p:sp>).)*<\/p:sp>/gs)].map(m=>m[0]).filter(sp=>sp.includes(`name="${name}"`));
async function properties(file){
  const app=await part(file,'docProps/app.xml'),core=await part(file,'docProps/core.xml');
  return {application:app.match(/<Application>([^<]*)<\/Application>/)?.[1],keywords:core.match(/<cp:keywords>([^<]*)<\/cp:keywords>/)?.[1],creator:core.match(/<dc:creator>([^<]*)<\/dc:creator>/)?.[1]};
}

// Every slide has exactly one mark, inside the slide, bottom-right, reading HS; the properties name Harness Slides; the package stays valid.
async function assertMarked(file){
  const size=(await part(file,'ppt/presentation.xml')).match(/<p:sldSz cx="(\d+)" cy="(\d+)"/),width=Number(size[1]),height=Number(size[2]),slides=await slideParts(file);
  assert.ok(slides.length>0);
  for(const name of slides){
    const xml=await part(file,name),marks=shapesNamed(xml,NAME);
    assert.equal(marks.length,1,`${name} has one mark`);
    const [mark]=marks,[,x,y]=mark.match(/<a:off x="(\d+)" y="(\d+)"\/>/).map(Number),[,cx,cy]=mark.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/).map(Number);
    assert.ok(x>=0&&y>=0&&x+cx<=width&&y+cy<=height,`${name}: the mark lies inside the slide`);
    assert.equal(width-(x+cx),109728);assert.equal(height-(y+cy),109728);assert.ok(x>width/2&&y>height/2,'bottom-right');
    assert.equal([...mark.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m=>m[1]).join(''),'HS');
    assert.match(mark,/descr="Made with Harness Slides"/);assert.match(mark,/sz="600"/);assert.match(mark,/<a:srgbClr val="8C8C8C"\/>/);assert.match(mark,/<a:latin typeface="\+mn-lt"\/>/);
    assert.doesNotMatch(mark,/<p:ph\b|<a:normAutofit|<a:spAutoFit|alpha/);
    // It is the last shape on the slide, and its ID is not used by another shape there.
    assert.ok(xml.lastIndexOf('</p:sp>')===xml.indexOf(mark)+mark.length-'</p:sp>'.length);
    const ids=[...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,`${name}: shape IDs are unique`);
  }
  const props=await properties(file);
  assert.equal(props.application,'Harness Slides');assert.match(props.keywords,/Harness Slides/);assert.ok(props.creator&&props.creator!=='PptxGenJS');
  // PptxGenJS, and pptx-automizer after it, declare slide masters they never write; those problems come before any mark.
  const problems=await audit(file);assert.deepEqual(problems.filter(p=>!/^(override without part|duplicate override) ppt\/slideMasters\/slideMaster\d+\.xml$/.test(p)),[]);
  // Marking again adds nothing: every slide and both property parts are unchanged.
  const again=file.replace(/\.pptx$/,'-again.pptx'),report=JSON.parse((await exec('python3',['-B',marker,file,again])).stdout);
  assert.equal(report.marked,0);assert.deepEqual(await audit(again),problems);
  for(const name of [...slides,'docProps/app.xml','docProps/core.xml','[Content_Types].xml','_rels/.rels'])assert.equal(await part(again,name),await part(file,name),`${name} is unchanged by a second mark`);
}

// A deck the user brings: written straight by PptxGenJS, so it has no mark and the default PptxGenJS properties.
async function userDeck(file){
  const {default:PptxGenJS}=await import('pptxgenjs'),pptx=new PptxGenJS();pptx.layout='LAYOUT_WIDE';
  for(const [i,text] of ['Quarterly review','Next steps'].entries())pptx.addSlide().addText(text,{x:1,y:1,w:6,h:1,objectName:`user_text_${i+1}`});
  await writeFile(file,await pptx.write({outputType:'nodebuffer'}));
}

test('a native composition render marks every slide and the document properties, once',async t=>{
  const dir=await temporary(t),brandFile=join(dir,'brand.json'),compFile=join(dir,'composition.json'),compiled=join(dir,'compiled'),deck=join(dir,'deck.pptx');
  await writeFile(brandFile,JSON.stringify(await brand(dir)));
  await writeFile(compFile,JSON.stringify({version:1,title:'Marked deck',slides:[{id:'first_slide',title:'First',sources:['brief:test'],canvas:{type:'box',id:'first_box',text:'One'}},{id:'second_slide',title:'Second',sources:['brief:test'],canvas:{type:'box',id:'second_box',text:'Two'}}]}));
  await run('compose','compile','--file',compFile,'--brand',brandFile,'--output',compiled);
  const result=await run('compose','render','--file',compiled,'--output',deck);
  assert.equal(result.emitter,'native template');assert.equal(result.slides,2);
  await assertMarked(deck);
  // The mark is never a slide's title.
  assert.deepEqual((await pptxTool('inspect',[deck])).slides.map(s=>s.title),['First','Second']);
});

test('pptx render of a scene marks every slide and the document properties, once',async t=>{
  const dir=await temporary(t),deck=join(dir,'scene.pptx');
  const result=await run('pptx','render','--file',example,'--output',deck);
  assert.equal(result.slides,JSON.parse(await readFile(example,'utf8')).slides.length);
  await assertMarked(deck);
});

test('pptx compose from a template marks every slide and the document properties, once',async t=>{
  const dir=await temporary(t),source=join(dir,'template.pptx'),plan=join(dir,'plan.json'),deck=join(dir,'composed.pptx');
  await userDeck(source);assert.equal(shapesNamed(await part(source,'ppt/slides/slide1.xml'),NAME).length,0);
  await writeFile(plan,JSON.stringify({root:source,sources:[{name:'template',file:source}],slides:[{source:'template',number:2},{source:'template',number:1}]}));
  await run('pptx','compose','--plan',plan,'--output',deck);
  await assertMarked(deck);
});

test('pptx patch of a deck the user brought adds no mark and leaves its properties alone',async t=>{
  const dir=await temporary(t),source=join(dir,'theirs.pptx'),plan=join(dir,'patch.json'),output=join(dir,'edited.pptx');
  await userDeck(source);
  const before=await pptxTool('inspect',[source]),slide=before.slides[0],object=slide.objects.find(o=>o.name==='user_text_1');
  await writeFile(plan,JSON.stringify({sourceSha256:before.sha256,operations:[{slide:slide.id,object:object.id,expectedHash:object.contentHash,text:'Annual review'}]}));
  const report=await pptxTool('patch',[source,plan,output]);assert.equal(report.preservation.preserved,true);
  for(const name of await slideParts(output))assert.equal(shapesNamed(await part(output,name),NAME).length,0,`${name} has no mark`);
  for(const name of ['docProps/app.xml','docProps/core.xml'])assert.equal(await part(output,name),await part(source,name));
  assert.notEqual((await properties(output)).application,'Harness Slides');
});

test('the mark keeps existing keywords and a named author, and creates the property parts a package lacks',async t=>{
  const dir=await temporary(t),source=join(dir,'source.pptx');await userDeck(source);
  // Rewrite the package: once with an author and keywords of its own, once with no property parts at all.
  const rewrite=async(name,mode)=>{const out=join(dir,name);await exec('python3',['-c',`import re,sys,zipfile
src,dst,mode=sys.argv[1:]
with zipfile.ZipFile(src) as a, zipfile.ZipFile(dst,'x',zipfile.ZIP_DEFLATED) as b:
    for i in a.infolist():
        data=a.read(i).decode('utf-8') if i.filename.endswith(('.xml','.rels')) else a.read(i)
        if mode=='bare':
            if i.filename.startswith('docProps/'): continue
            if i.filename=='_rels/.rels': data=re.sub(r'<Relationship [^>]*docProps/[^>]*/>','',data)
            if i.filename=='[Content_Types].xml': data=re.sub(r'<Override PartName="/docProps/[^>]*/>','',data)
        elif i.filename=='docProps/core.xml':
            data=re.sub(r'<dc:creator>[^<]*</dc:creator>','<dc:creator>Ana &amp; Co</dc:creator>',data)
            data=re.sub(r'<cp:keywords>[^<]*</cp:keywords>|<cp:keywords/>','',data).replace('</cp:coreProperties>','<cp:keywords>Q3; finance</cp:keywords></cp:coreProperties>')
        b.writestr(i,data)`,source,out,mode]);return out;};
  const own=await rewrite('own.pptx','own'),bare=await rewrite('bare.pptx','bare');
  assert.equal((await exec('unzip',['-Z1',bare])).stdout.includes('docProps/'),false);
  for(const [file,expected] of [[source,{keywords:'Harness Slides',creator:'Harness Slides'}],[own,{keywords:'Q3; finance; Harness Slides',creator:'Ana &amp; Co'}],[bare,{keywords:'Harness Slides',creator:'Harness Slides'}]]){
    const marked=file.replace(/\.pptx$/,'-marked.pptx'),report=JSON.parse((await exec('python3',['-B',marker,file,marked])).stdout);
    assert.equal(report.marked,2);assert.deepEqual(await properties(marked),{application:'Harness Slides',...expected});
    await assertMarked(marked);
  }
});
