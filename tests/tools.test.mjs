// Finding the tools a render needs, and saying why one failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {temporary} from './fixtures.mjs';
import * as shared from '../scripts/lib/common.mjs';
import {printAccessToken} from '../scripts/google-drive-deck.mjs';
import {renderPptx,renderSignature} from '../scripts/lib/slide-review.mjs';
import {compileCompositionFile} from '../scripts/lib/compose-file.mjs';
import {previewComposition} from '../scripts/lib/compose-preview.mjs';

const cli=fileURLToPath(new URL('../scripts/harness-slides.mjs',import.meta.url));
const run=(args,env)=>new Promise(done=>execFile(process.execPath,[cli,...args],{env},(error,stdout,stderr)=>done({code:error?.code??0,stdout,stderr})));
const failed=(code,stderr='')=>Object.assign(new Error('Command failed: soffice --headless --convert-to pdf'),{code,stderr});

test('a tool that PATH leaves out is used from where it is usually installed',async t=>{
  const dir=await temporary(t),places=['/Applications/LibreOffice.app/Contents/MacOS/soffice','/opt/homebrew/bin/soffice','/usr/local/bin/soffice'].filter(existsSync);
  await mkdir(join(dir,'bin'));await writeFile(join(dir,'bin','soffice'),'#!/bin/sh\necho mine\n',{mode:0o755});
  assert.equal(shared.toolPath('soffice',join(dir,'bin')),'soffice');assert.equal((await shared.exec('soffice',[],{env:{PATH:join(dir,'bin')}})).stdout,'mine\n');
  if(places.length)assert.ok(shared.toolPath('soffice',dir).startsWith('/'));else assert.equal(shared.toolPath('soffice',dir),'soffice');
  // Only the tools a render needs are looked for; another command is started as given.
  assert.equal(shared.toolPath('git',dir),'git');assert.equal(shared.toolPath(join(dir,'soffice'),dir),join(dir,'soffice'));
});

test('a missing Google Cloud CLI says what to install and what works without it',async()=>{
  await assert.rejects(printAccessToken(async()=>{throw Object.assign(new Error('spawn gcloud ENOENT'),{code:'ENOENT'});}),/gcloud\) was not found.*Install it.*--renderer local/);
});

test('a failed local render gives the exit code, the reason and a sandbox hint',async t=>{
  const dir=await temporary(t),file=join(dir,'composition.json'),build=join(dir,'build');
  await writeFile(file,JSON.stringify({version:1,title:'Tools',slides:[{id:'slide_one',title:'One part waits for another',sources:['notes'],notes:'Say it.',canvas:{type:'stack',direction:'row',gap:'wide',children:[{type:'box',id:'first_box',text:'First'},{type:'box',id:'second_box',text:'Second'}]}}]}));
  await compileCompositionFile({file,output:build});
  const tools=convert=>async(command,args)=>command!=='soffice'||args[0]==='--version'?{stdout:command==='fc-list'?file:'fixture v1'}:convert();
  const expected=/Local render failed: LibreOffice exit code 134: cannot connect to the window server\. If this command runs in a sandbox/;
  await assert.rejects(previewComposition({file:build,output:join(dir,'one'),renderer:'local'},{run:tools(async()=>{throw failed(134,'cannot connect to the window server\n');})}),expected);
  await assert.rejects(renderPptx({file:join(dir,'deck.pptx'),output:dir,selected:[1],run:tools(async()=>{throw failed(134,'cannot connect to the window server\n');})}),expected);
  // Finishing without a picture is a failure too, and what the tool wrote is passed on.
  await assert.rejects(previewComposition({file:build,output:join(dir,'two'),renderer:'local'},{run:tools(async()=>({stdout:'',stderr:'no export filter'}))}),/finished without writing a PDF \(exit code 0: no export filter\).*sandbox/);
  const empty=tools(async()=>({stdout:'',stderr:'no export filter'})),blind=async(command,args)=>{if(command==='pdfinfo')throw failed(1,'cannot open file');return empty(command,args);};
  await assert.rejects(renderPptx({file:join(dir,'deck.pptx'),output:dir,selected:[1],run:blind}),/wrote no PDF.*no export filter/);
  await assert.rejects(renderSignature({renderer:'local',run:async()=>{throw failed('SIGABRT');}}),/soffice did not start/);
});

test('a studio that may not open a port says so',async t=>{
  const dir=await temporary(t),busy=(await import('node:net')).createServer();
  const port=await new Promise((done,fail)=>{busy.once('error',fail);busy.listen(0,'127.0.0.1',()=>done(busy.address().port));}).catch(()=>null);
  if(port===null){t.skip('this test runs in a sandbox without local ports');return;}
  t.after(()=>busy.close());
  const file=join(dir,'composition.json');await writeFile(file,JSON.stringify({version:1,title:'Tools',slides:[{id:'slide_one',title:'One part waits for another',sources:['notes'],notes:'Say it.',canvas:{type:'stack',direction:'row',gap:'wide',children:[{type:'box',id:'first_box',text:'First'},{type:'box',id:'second_box',text:'Second'}]}}]}));
  await compileCompositionFile({file,output:join(dir,'build')});
  const result=await run(['studio','--project',join(dir,'build'),'--port',String(port)],process.env);
  assert.equal(result.code,1);assert.match(result.stderr,/port \d+ is in use. Choose another --port/);
});
