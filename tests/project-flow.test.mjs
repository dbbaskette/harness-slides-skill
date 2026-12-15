// One deck project over time: studio edits beside new compiles, previews beside each other, critiques, and stopped builds.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {temporary,sceneFixture} from './fixtures.mjs';
import {encodePng} from '../scripts/lib/contact-sheet.mjs';
import {compileCompositionFile} from '../scripts/lib/compose-file.mjs';
import * as preview from '../scripts/lib/compose-preview.mjs';
import {loadCompositionProject,compositionStatus,editCompositionProject,restoreCompositionProject,buildCompositionProject} from '../scripts/lib/composition-project.mjs';
import {initWorkspace,buildWorkspace} from '../scripts/lib/workspace.mjs';

const {previewComposition,recordCritique}=preview,png=encodePng({width:16,height:9,rgb:Buffer.alloc(16*9*3,200)}),json=async file=>JSON.parse(await readFile(file,'utf8'));
const box=(id,text)=>({type:'box',id,text});
const deck=()=>({version:1,title:'Flow',direction:{focal:'headingPrimary',neutral:'canvasSecondary'},slides:['one','two'].map((n,i)=>({id:`slide_${n}`,title:`Part ${n} waits for the other`,sources:['notes'],notes:'Say it.',brief:{relation:'contrast',...(i?{}:{focal:`first_${n}`})},canvas:{type:'stack',direction:'row',gap:'wide',children:[box(`first_${n}`,'Source'),box(`second_${n}`,'Destination')]}}))});
// LibreOffice and Poppler stand-ins: one page picture per slide.
const tools=async(command,args)=>{
  if(args[0]==='-v'||args[0]==='--version')return {stdout:'fixture renderer v1'};
  if(command==='fc-list')return {stdout:new URL('../package.json',import.meta.url).pathname};
  if(command==='pdfinfo')return {stdout:'Pages: 2'};
  if(command==='pdftoppm')await writeFile(args.at(-1)+'.png',png);else await writeFile(join(args[args.indexOf('--outdir')+1],'deck.pdf'),'%PDF-1.7 fixture');
  return {stdout:''};
};
const answers=p=>({deckSha256:p.deckSha256,reviewer:'author',slides:p.slides.map(s=>({id:s.id,answers:Array(8).fill(true),note:`SCRIPTED FIXTURE inspected ${s.id}`})),findings:[]});
async function project(t){
  const dir=await temporary(t),root=join(dir,'deck');let n=0;await mkdir(root);await writeFile(join(dir,'picture.png'),png);
  const compile=async(comp,extra={})=>{const file=join(dir,`source-${++n}.json`);await writeFile(file,JSON.stringify(comp));return compileCompositionFile({file,project:root,output:join(root,`build-${n}`),...extra});};
  const look=(file,name,extra={})=>previewComposition({file,output:join(root,name),renderer:'local',...extra},{run:tools});
  const edit=async(id,text)=>editCompositionProject({root,id,fields:{text},expectedDigest:(await loadCompositionProject(root)).current.sceneDigest});
  return {dir,root,compile,look,edit};
}

test('a compile that would drop a studio edit is refused, with the file to start from',async t=>{
  const {root,compile,edit}=await project(t);await compile(deck());await edit('slide_one_title','The person\'s own title');
  const newest=await loadCompositionProject(root),later=deck();later.slides[1].title='A new claim for part two';
  const error=await compile(later).then(()=>assert.fail('expected a refusal'),e=>e);
  assert.match(error.message,/v000002 \(.+\), was edited after the last compile, and this source does not have those edits: slide_one title\. Start from /);assert.ok(error.message.includes(join(newest.compiled,'composition.json')));
  assert.equal(error.problem.code,'project-edited');assert.match(error.problem.next,/--replace-edits/);
  assert.equal((await loadCompositionProject(root)).versions.length,2);assert.deepEqual((await readdir(root)).filter(n=>n.startsWith('build-')),['build-1']);
  // From the named file, the same change goes through and keeps the edit.
  const kept=await json(join(newest.compiled,'composition.json'));kept.slides[1].title='A new claim for part two';await compile(kept);
  assert.deepEqual((await loadCompositionProject(root)).composition.slides.map(s=>s.title),['The person\'s own title','A new claim for part two']);
  // A compile follows a compile as before, and the same content is never refused.
  await compile(later);await edit('first_one','Edited');await compile((await loadCompositionProject(root)).composition);
  await edit('first_one','Edited again');await compile(later,{'replace-edits':true});assert.equal((await loadCompositionProject(root)).composition.slides[0].canvas.children[0].text,'Source');
});

test('a restored version and an edited deck with pictures are protected without false alarms',async t=>{
  const {dir,root,compile,edit}=await project(t),first=deck();
  first.slides[0].canvas.children.push({type:'image',id:'shared_picture',src:join(dir,'picture.png'),alt:'A picture'});await compile(first);
  const second=structuredClone(first);second.slides[0].title='A claim that was taken back';await compile(second);
  await restoreCompositionProject({root,id:'v000001',expectedDigest:(await loadCompositionProject(root)).current.sceneDigest});
  second.slides[1].notes='Say more.';await assert.rejects(compile(second),/Restored v000001.*slide_one title/);
  // The first source has everything the restore brought back; its picture has another path but the same content.
  first.slides[1].notes='Say more.';await compile(first);
  await edit('second_two','Edited');const changed=structuredClone(first);changed.slides[1].canvas.children[1].text='Edited';await compile(changed);
});

test('a single-slide preview leaves the whole-deck preview and its critique in place',async t=>{
  const {dir,root,compile,look}=await project(t),{output}=await compile(deck()),whole=await look(output,'whole');
  await writeFile(join(dir,'answers.json'),JSON.stringify(answers(whole)));await recordCritique({file:whole.output,assessment:join(dir,'answers.json')});
  const before=await compositionStatus(root);assert.match(before.status,/^critiqued/);
  await look(output,'single',{slide:'slide_two'});assert.deepEqual(await compositionStatus(root),before);
  // Drawn again with the same result, the critique stays; a new one can still replace it, once.
  const again=await look(output,'again');assert.match(again.critique,/^clear; kept/);assert.equal((await compositionStatus(root)).status,before.status);
  await recordCritique({file:again.output,assessment:join(dir,'answers.json')});await assert.rejects(recordCritique({file:again.output,assessment:join(dir,'answers.json')}),/already has a critique/);
  // A changed deck starts without one.
  const changed=deck();changed.slides[0].title='Another claim for part one';const next=await look((await compile(changed)).output,'next');assert.equal(next.critique,undefined);assert.equal((await compositionStatus(root)).status,'rendered; critique required');
});

test('previews made at the same time, or of an older version, are recorded on the version they show',async t=>{
  const {root,compile,look}=await project(t),first=await compile(deck()),changed=deck();changed.slides[0].title='Another claim for part one';const second=await compile(changed);
  const made=await Promise.all([look(first.output,'a'),look(second.output,'b'),look(second.output,'c',{slide:'slide_one'})]);
  assert.match(made[0].registration,/Recorded on v000001.*newest version is v000002/);assert.equal(made[1].registration,undefined);
  const {versions}=await loadCompositionProject(root);assert.deepEqual(versions.map(v=>v.preview?.path),['a','b']);
  // A project that cannot record it does not cost the preview.
  const manifest=await json(join(root,'project.json'));await writeFile(join(root,'project.json'),JSON.stringify({...manifest,versions:[]}));
  const good=await look(second.output,'d');assert.match(good.registration,/complete, but the project could not record it: no version/);assert.equal(good.slides.length,2);
});

test('a stopped build is made again and a finished one is reported, not refused',async t=>{
  const dir=await temporary(t),root=join(dir,'workspace'),build=join(root,'versions/v000001/build');await initWorkspace({root,scene:await sceneFixture(),format:'pptx'});
  await mkdir(build);await writeFile(join(build,'deck.pptx'),'half a deck');await mkdir(join(root,'versions/v000001/.build-left'));
  const made=await buildWorkspace({root});assert.equal(made.status,'unreviewed draft');assert.equal(made.build,build);
  assert.deepEqual((await readdir(join(root,'versions/v000001'))).sort(),['build','preview.html','scene.json','version.json']);
  const again=await buildWorkspace({root});assert.equal(again.status,'already built');assert.deepEqual(again.artifacts,made.artifacts);
  await writeFile(join(build,'deck.pptx'),'changed');await assert.rejects(buildWorkspace({root}),/Built artifact changed/);
  // A composition project whose deck was written but never recorded.
  const {root:deckRoot,compile}=await project(t),{output}=await compile(deck());await mkdir(join(output,'build'));await writeFile(join(output,'build/deck.pptx'),'half a deck');
  const built=await buildCompositionProject(deckRoot);assert.equal(built.output,join(output,'build/deck.pptx'));assert.equal((await buildCompositionProject(deckRoot)).status,'unchanged build');assert.match((await compositionStatus(deckRoot)).status,/^built/);assert.deepEqual(await readdir(join(output,'build')),['deck.pptx']);
});

test('answers written to critique.json are accepted there, and the packet asks about one emphasis or none',async t=>{
  const {compile,look,dir}=await project(t),whole=await look((await compile(deck())).output,'whole'),file=join(whole.output,'critique.json'),packet=await json(whole.critic);
  assert.equal(packet.questions[2],'Is there one clear emphasis, or none where the slide compares equals?');assert.deepEqual(packet.slides.map(s=>s.focal),['first_one',null]);
  // Answers that are not finished are refused with what to fix and stay as they were written.
  await writeFile(file,JSON.stringify({...answers(whole),reviewer:'someone'}));await assert.rejects(recordCritique({file:whole.output,assessment:file}),/reviewer is/);assert.equal((await json(file)).reviewer,'someone');
  await writeFile(file,JSON.stringify(answers(whole)));assert.equal((await recordCritique({file:whole.output,assessment:file})).status,'clear');
  assert.equal((await json(file)).packetDigest.length,64);await assert.rejects(recordCritique({file:whole.output,assessment:file}),/already has a critique/);
  const other=await look((await compile({...deck(),title:'Other'})).output,'other');await writeFile(join(other.output,'critique.json'),JSON.stringify(answers(other)));await writeFile(join(dir,'elsewhere.json'),JSON.stringify(answers(other)));
  await assert.rejects(recordCritique({file:other.output,assessment:join(dir,'elsewhere.json')}),/holds answers that are not recorded yet/);
});

test('compose preview prints what its caller acts on and the packet is compact',async t=>{
  const {compile,look}=await project(t),whole=await look((await compile(deck())).output,'whole'),short=preview.previewSummary(whole),text=await readFile(whole.critic,'utf8');
  assert.deepEqual(Object.keys(short),['output','deck','contactSheet','critic','repair','slides']);assert.deepEqual([short.deck,short.contactSheet,short.critic,short.slides[0].image],['deck.pptx','contact-sheet.png','critic.json','slide-01.png']);
  for(const s of short.slides)assert.deepEqual(Object.keys(s).filter(k=>k!=='findings'),['id','image']);
  const found=whole.slides.map(s=>({...s,findings:s.id==='slide_one'?[{severity:'warn',code:'x'}]:[]})),some=preview.previewSummary({...whole,slides:found});assert.deepEqual(some.slides.map(s=>s.findings?.length),[1,undefined]);
  assert.equal(preview.previewSummary({...whole,fileId:'f',url:'https://docs.example.invalid/f',pool:{receipt:'f:1'},next:'again'}).receipt,'f:1');
  // Everything is still in preview.json, and one worked answer stands for all slides.
  const all=await json(join(whole.output,'preview.json'));assert.ok(all.native&&all.renderEvidence&&all.deckSha256);
  assert.equal(text.trim().split('\n').length,1);assert.equal(JSON.parse(text).answer.slides.length,1);assert.doesNotMatch(text,/\[null/);
});
