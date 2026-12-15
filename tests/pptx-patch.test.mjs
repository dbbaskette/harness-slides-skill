// Guarded text patches of a deck someone brought: line breaks, and objects with no text to replace.
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,access} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporary} from './fixtures.mjs';
import {part,audit} from './native-fixtures.mjs';
import {renderPptxScene} from '../scripts/lib/pptx-render.mjs';
import {pptxTool} from '../scripts/lib/presentation-tools.mjs';

const run=promisify(execFile);
// A rendered deck with three shapes added by hand: an empty body placeholder, a slide number field, and a mixed-style line.
async function source(t) {
  const dir=await temporary(t),plain=join(dir,'plain.pptx'),file=join(dir,'source.pptx'),sp=(id,name,holder,body)=>`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${holder}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p>${body}</a:p></p:txBody></p:sp>`;
  await renderPptxScene({version:2,title:'Harbour',mode:'new',canvas:{width:960,height:540},slides:[{id:'only_slide',title:'Harbour',sources:['brief:test'],elements:[{id:'only_text',type:'text',x:40,y:40,width:400,height:90,text:'Crews arrive',fontSize:20,bold:true}]}]},plain);
  const added=sp(60,'Empty body','<p:ph type="body" idx="1"/>','<a:endParaRPr lang="en-US"/>')+sp(61,'Number','<p:ph type="sldNum" idx="12"/>','<a:fld id="{00000000-0000-4000-8000-000000000001}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld>')
    +sp(62,'Mixed','','<a:r><a:rPr lang="en-US" i="1"><a:solidFill><a:srgbClr val="2867B2"/></a:solidFill></a:rPr><a:t>Early </a:t></a:r><a:r><a:t>tide</a:t></a:r>');
  await run('python3',['-c',`import sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as a, zipfile.ZipFile(sys.argv[2],'x') as b:
    for i in a.infolist():
        d=a.read(i)
        if i.filename=='ppt/slides/slide1.xml': d=d.replace(b'</p:spTree>',sys.argv[3].encode()+b'</p:spTree>')
        b.writestr(i.filename,d)`,plain,file,added]);
  const inventory=await pptxTool('inspect',[file]),slide=inventory.slides[0],object=name=>slide.objects.find(o=>o.name===name);
  const patch=async(name,change,out='patched.pptx')=>{const plan=join(dir,'plan.json'),o=object(name);await writeFile(plan,JSON.stringify({sourceSha256:inventory.sha256,operations:[{slide:slide.id,object:o.id,expectedHash:o.contentHash,...change}]}));return pptxTool('patch',[file,plan,join(dir,out)]);};
  return {dir,file,patch};
}

test('a patched line break is a real line break in the style of its run',async t=>{
  const {dir,file,patch}=await source(t),report=await patch('only_text',{text:'Crews arrive\nbefore <the>\r\ntide'}),output=join(dir,'patched.pptx');
  assert.equal(report.preservation.preserved,true);assert.deepEqual(report.preservation.changedParts,['ppt/slides/slide1.xml']);assert.deepEqual(await audit(output),[]);
  const old=await part(file,'ppt/slides/slide1.xml'),xml=await part(output,'ppt/slides/slide1.xml'),style=old.match(/Crews arrive/)&&old.slice(0,old.indexOf('Crews arrive')).match(/<a:rPr(?:(?!<a:rPr).)*<\/a:rPr>(?=<a:t>$)/s)[0];
  const words=[...xml.matchAll(/<a:r><a:rPr.*?<\/a:rPr><a:t>(.*?)<\/a:t><\/a:r>/gs)].map(m=>m[1]).slice(0,3);assert.deepEqual(words,['Crews arrive','before &lt;the&gt;','tide']);
  assert.equal(xml.split(`</a:t></a:r><a:br>${style}</a:br><a:r>${style}<a:t>`).length,3);
  // Everything before and after the run is byte for byte as it was.
  const at=old.indexOf('Crews arrive');assert.ok(xml.startsWith(old.slice(0,at)));assert.ok(xml.endsWith(old.slice(at+'Crews arrive'.length)));
  // One run of several takes breaks too, with or without a style of its own.
  await patch('Mixed',{runs:[{index:0,text:'Early\n'},{index:1,text:'high\ntide'}]},'mixed.pptx');
  const mixed=await part(join(dir,'mixed.pptx'),'ppt/slides/slide1.xml');assert.match(mixed,/<a:t>Early<\/a:t><\/a:r><a:br><a:rPr lang="en-US" i="1">.*?<\/a:rPr><\/a:br><a:r><a:rPr lang="en-US" i="1">.*?<a:t><\/a:t><\/a:r><a:r><a:t>high<\/a:t><\/a:r><a:br><\/a:br><a:r><a:t>tide<\/a:t>/s);
});

test('a patch that cannot work says why, and writes nothing',async t=>{
  const {dir,patch}=await source(t);
  await assert.rejects(()=>patch('Empty body',{text:'Words'}),/Object 60 \(Empty body\) holds no text to replace: it is an empty body placeholder/);
  await assert.rejects(()=>patch('Number',{text:'1\n2'}),/This text is a field, such as a slide number or date; it holds one line/);
  await assert.rejects(()=>patch('Mixed',{text:'Words'}),/has 2 text runs.*use runs/);
  await assert.rejects(()=>access(join(dir,'patched.pptx')),/ENOENT/);
});
