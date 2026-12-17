import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {appendFile,mkdir,readFile,symlink,writeFile} from 'node:fs/promises';
import {temporary} from './fixtures.mjs';
import {exec} from '../scripts/lib/common.mjs';
import {usage} from '../scripts/lib/usage.mjs';
const task='a'.repeat(32),id='01941234-ffff-7000-a000-000000000000';
const line=value=>JSON.stringify(value)+'\n';
const claude=(id,output=12)=>line({type:'assistant',message:{id,content:'secret words',usage:{input_tokens:5,cache_creation_input_tokens:2,cache_read_input_tokens:10,output_tokens:output}}});
async function fixture(t){
  const project=await temporary(t),dir=join(project,'projects','sample'),file=join(dir,id+'.jsonl');
  await mkdir(dir,{recursive:true});await writeFile(file,claude('before-task',100));
  const env={CLAUDE_CODE_SESSION_ID:id,CLAUDE_CONFIG_DIR:project};
  let time=0;
  const run=(action,opts={})=>usage(action,{project,task,...opts},{env,now:()=>time+=500});
  return {project,file,env,run,stage:stage=>run('stage',{stage})};
}
test('Claude separates phases, cache writes and reads, pause and resume, repeated IDs and distinct retries',async t=>{
  const {run,stage,file}=await fixture(t);
  assert.equal((await stage('analysis')).host,'claude');
  await appendFile(file,claude('first',2)+claude('first')+claude('first'));
  await stage('review');
  await appendFile(file,claude('reviewer'));
  const pause=await run('report',{slides:2});
  assert.deepEqual(pause.tokens,{input:34,cacheRead:20,cacheWrite:4,output:24,total:58});
  await appendFile(file,claude('unrelated'));
  await stage('review');await appendFile(file,claude('retry'));
  const result=await run('report');
  assert.equal(result.coverage,'observed');assert.equal(result.reviewPasses,2);
  assert.equal(result.elapsedMs,1500);assert.equal(result.perSlide,44);
  assert.deepEqual(result.byStage.map(s=>s.tokens.total),[29,58]);
  assert.deepEqual(await run('report'),result);
  assert.doesNotMatch(await readFile(result.path,'utf8'),/secret words|before-task|unrelated|reviewer|01941234|jsonl/);
});
test('Codex uses request deltas once per cumulative position and excludes replayed rate limit events',async t=>{
  const {run,stage,project,env}=await fixture(t);
  delete env.CLAUDE_CODE_SESSION_ID;Object.assign(env,{CODEX_THREAD_ID:id,CODEX_HOME:project});
  const day=new Date(parseInt('01941234ffff',16)).toISOString().slice(0,10).split('-');
  const dir=join(project,'sessions',...day),file=join(dir,'rollout-today-'+id+'.jsonl');
  const row=n=>line({payload:{type:'token_count',info:{total_token_usage:{total_tokens:n},last_token_usage:{input_tokens:18,cached_input_tokens:5,output_tokens:2,total_tokens:20}}}});
  await mkdir(dir,{recursive:true});await writeFile(file,row(400));
  await stage('assets');await appendFile(file,row(420)+row(420)+row(440));
  assert.deepEqual((await run('report')).tokens,{input:36,output:4,cacheRead:10,cacheWrite:0,total:40});
});
test('missing counters, corrupt lines, disabled logs and rotation surface coverage gaps',async t=>{
  const {run,stage,file,env}=await fixture(t);
  env.HARNESS_SLIDES_USAGE='off';
  await stage('analysis');await appendFile(file,claude('ignore'));
  const empty=await run('report');
  assert.equal(empty.tokens,null);assert.equal(empty.coverage,'unavailable');
  delete env.HARNESS_SLIDES_USAGE;
  await stage('design');await appendFile(file,'broken\n'+claude('design'));
  await stage('review');await writeFile(file,'');
  const partial=await run('report');assert.equal(partial.coverage,'partial');
  assert.equal(partial.tokens.total,29);assert.deepEqual(partial.byStage.map(s=>s.unmeasuredIntervals),[1,1,1]);
});
test('concurrent usage imports are idempotent, task scoped and validated',async t=>{
  const {run,project}=await fixture(t);
  const record=(id,input=10)=>run('record',{stage:'build',events:[{id,provider:'other',input,output:3}]});
  await Promise.all([record('alpha'),record('beta'),record('alpha')]);
  await assert.rejects(record('alpha',11),/Conflicting/);
  await assert.rejects(record('third',-1),/Invalid usage/);
  await assert.rejects(run('stage',{stage:'unknown'}),/Choose/);
  await assert.rejects(run('report',{task:'../outside'}),/task ID/);
  await assert.rejects(run('report',{slides:0}),/positive/);
  assert.equal((await run('report')).tokens.total,26);
  assert.equal((await run('report',{task:'b'.repeat(32)})).tokens,null);
  const outside=await temporary(t);
  await symlink(project,join(outside,'.harness-slides'));await assert.rejects(run('report',{project:outside}),/real project/);
});
test('installed CLI contract supports stage, record and report with no host log',async t=>{
  const {project}=await fixture(t);
  const cli=async(...args)=>JSON.parse((await exec(process.execPath,['scripts/harness-slides.mjs','usage',...args,'--project',project,'--task',task],{env:{...process.env,HARNESS_SLIDES_USAGE:'off'}})).stdout);
  const file=join(project,'events.json');await writeFile(file,JSON.stringify([{provider:'other',id:'worker',input:8,output:4}]));
  await cli('stage','--stage','build');
  await cli('record','--stage','build','--file',file);
  const report=await cli('report','--slides','2');
  assert.equal(report.perSlide,6);assert.equal(report.coverage,'partial');
});

test('an unfinished line is counted only when complete and the earlier stage remains flagged',async t=>{
  const {run,stage,file}=await fixture(t),row=claude('delayed');
  await stage('build');
  await appendFile(file,claude('done')+row.slice(0,21));
  await stage('review');
  await appendFile(file,row.slice(21));
  const result=await run('report');
  assert.equal(result.tokens.total,58);assert.equal(result.coverage,'partial');
  assert.deepEqual(result.byStage.map(s=>s.unmeasuredIntervals),[1,0]);
});
