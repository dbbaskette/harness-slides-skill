// What the command line says and refuses around one deck: inspect and patch, required outputs, marks, unreadable input.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {temporary} from './fixtures.mjs';
import {encodePng} from '../scripts/lib/contact-sheet.mjs';

const cli=fileURLToPath(new URL('../scripts/harness-slides.mjs',import.meta.url));
const run=(args,cwd)=>new Promise(done=>execFile(process.execPath,[cli,...args],{cwd,maxBuffer:16*1024*1024},(error,stdout,stderr)=>done({code:error?.code??0,stdout,stderr})));
const ok=async(args,cwd)=>{const r=await run(args,cwd);assert.equal(r.code,0,r.stderr+r.stdout);return JSON.parse(r.stdout);};
const refused=async(args,pattern,cwd)=>{const r=await run(args,cwd);assert.equal(r.code,1,r.stdout);assert.match(r.stderr+r.stdout,pattern);return r;};
const box=(id,text)=>({type:'box',id,text});
const deck=()=>({version:1,title:'Flow',slides:['one','two'].map(n=>({id:`slide_${n}`,title:`Part ${n} waits for the other`,sources:['notes'],notes:'Say it.',canvas:{type:'stack',direction:'row',gap:'wide',children:[box(`first_${n}`,'Run `start` and wait'),box(`second_${n}`,'Then stop')]}}))});
async function built(t){
  const dir=await temporary(t);await writeFile(join(dir,'composition.json'),JSON.stringify(deck()));
  await ok(['compose','compile','--file','composition.json','--output','build'],dir);await ok(['compose','render','--file','build','--output','deck.pptx'],dir);return dir;
}

test('pptx inspect narrows both forms and lists the runs a patch must name',async t=>{
  const dir=await built(t),short=await ok(['pptx','inspect','--file','deck.pptx','--slide','2'],dir);
  assert.deepEqual(short.slides.map(s=>s.number),[2]);
  const rich=short.slides[0].objects.find(o=>o.runs),plain=short.slides[0].objects.find(o=>o.text==='Then stop');
  assert.deepEqual(rich.runs,['Run ','start',' and wait']);assert.equal(plain.runs,undefined);
  const full=await ok(['pptx','inspect','--file','deck.pptx','--slide','2','--object',rich.id,'--json'],dir);
  assert.deepEqual(full.slides.map(s=>[s.number,s.objects.map(o=>o.id)]),[[2,[rich.id]]]);assert.ok(full.slides[0].objects[0].structureHash);assert.ok(full.layouts);
  await refused(['pptx','inspect','--file','deck.pptx','--slide','9','--json'],/No slide 9; the deck has 2/,dir);
  await refused(['pptx','inspect','--file','deck.pptx','--object','9999'],/No object 9999/,dir);
  // A whole-text patch of that object is refused with the runs to use, and the patch they describe works.
  const slide=short.slides[0].id,patch=operation=>writeFile(join(dir,'patch.json'),JSON.stringify({version:1,sourceSha256:short.sha256,operations:[{slide,object:rich.id,expectedHash:rich.contentHash,...operation}]}));
  await patch({text:'All new'});
  const r=await refused(['pptx','patch','--file','deck.pptx','--plan','patch.json','--output','new.pptx'],/has 3 text runs.*use runs/,dir);
  assert.ok(r.stderr.includes(`Object ${rich.id} (`)&&r.stderr.includes('{"index": 1, "text": "start"}'),r.stderr);
  await patch({runs:[{index:1,text:'stop'}]});await ok(['pptx','patch','--file','deck.pptx','--plan','patch.json','--output','new.pptx'],dir);
  assert.equal((await ok(['pptx','inspect','--file','new.pptx','--slide','2','--object',rich.id],dir)).slides[0].objects[0].text,'Run stop and wait');
});

test('pptx commands that write a deck ask for --output by name',async t=>{
  const dir=await temporary(t);await writeFile(join(dir,'plan.json'),'{}');
  await refused(['pptx','patch','--file','a.pptx','--plan','plan.json'],/pptx patch needs --output PATH/,dir);
  await refused(['pptx','render','--file','plan.json'],/pptx render needs --output PATH/,dir);
  await refused(['pptx','compose','--plan','plan.json'],/pptx compose needs --output PATH/,dir);
  assert.deepEqual(await readdir(dir),['plan.json']);
});

test('marks take ranges, and marks made at the same time are all kept',async t=>{
  const dir=await temporary(t),image=encodePng({width:2,height:2,rgb:Buffer.alloc(12,9)});await mkdir(join(dir,'in'));await writeFile(join(dir,'in','a.png'),image);
  await writeFile(join(dir,'in','previews.json'),JSON.stringify({presentationId:'deck',revision:'1',renderer:'fixture',expectedSlideCount:9,slides:Array.from({length:9},(_,i)=>({id:`slide_${i}`,hidden:false,image:'a.png'}))}));
  const {revision}=await ok(['review','--previews','in/previews.json','--output','review'],dir),mark=numbers=>run(['review','--output','review','--mark',numbers,'--revision',revision,'--note','Looked at this slide'],dir);
  const results=await Promise.all(['1','2','3','4','5','6'].map(mark));assert.deepEqual(results.map(r=>[r.code,r.stderr]),Array(6).fill([0,'']));
  assert.deepEqual(JSON.parse(await readFile(join(dir,'review/review.json'),'utf8')).pending,[7,8,9]);
  assert.deepEqual(JSON.parse((await mark('7-8, 9')).stdout).pending,[]);
  for(const bad of ['3-1','1-','a','1,,2'])await refused(['review','--output','review','--mark',bad,'--revision',revision,'--note','Looked'],/--mark takes slide numbers and ranges, such as 1-6,9/,dir);
});

test('unreadable input is named, and a folder that is not a build says how to make one',async t=>{
  const dir=await temporary(t);await writeFile(join(dir,'broken.json'),'{"version":1,}');await mkdir(join(dir,'empty'));
  for(const args of [['compose','compile','--file','broken.json'],['design','propose','--project','.','--file','broken.json'],['compose','compile','--file','broken.json','--json']])await refused(args,/broken\.json is not valid JSON/,dir);
  for(const args of [['compose','preview','--file','empty','--output','preview','--renderer','local'],['compose','render','--file','empty','--output','deck.pptx']])await refused(args,/empty is not a compiled composition: scene\.json is missing\. Compile it with compose compile --output/,dir);
});

test('a refused design proposal gives the revision to expect',async t=>{
  const dir=await temporary(t),file=fileURLToPath(new URL('fixtures/visual-contract/proposal.json',import.meta.url));
  const {revision}=await ok(['design','propose','--project','.','--file',file],dir);
  await refused(['design','propose','--project','.','--file',file],new RegExp(`--expected ${revision}`),dir);
});
