// A killed command must not block a project for good, and two commands at once must wait for each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,utimes} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {temporary} from './fixtures.mjs';
import * as shared from '../scripts/lib/common.mjs';

const common=new URL('../scripts/lib/common.mjs',import.meta.url).href,dead=2**22+12345,{withLock}=shared,busy='The record is busy';
const read=name=>readFile(new URL(`fixtures/visual-contract/${name}.json`,import.meta.url),'utf8').then(JSON.parse);
const fails=action=>action().then(()=>assert.fail('expected a refusal'),error=>error);

test('a lock names its owner, goes when the work ends and is taken over from a stopped process',async t=>{
  const path=join(await temporary(t),'.lock');
  const seen=await withLock(path,async()=>JSON.parse(await readFile(path,'utf8')),{busy});
  assert.equal(seen.pid,process.pid);assert.equal(existsSync(path),false);
  await assert.rejects(withLock(path,async()=>{throw new Error('the work failed');},{busy}),/the work failed/);assert.equal(existsSync(path),false);
  await writeFile(path,JSON.stringify({pid:dead,at:Date.now()}));
  assert.equal(await withLock(path,async()=>'taken over',{busy,waitMs:0}),'taken over');
  // An empty lock, as older versions made: respected while fresh, taken over once it is clearly old.
  await writeFile(path,'');
  const fresh=await fails(()=>withLock(path,async()=>1,{busy,waitMs:0}));
  assert.match(fresh.message,/The record is busy.*names no owner/);assert.match(fresh.problem.next,/remove it and retry/);assert.equal(await readFile(path,'utf8'),'');
  const old=new Date(Date.now()-3600_000);await utimes(path,old,old);
  assert.equal(await withLock(path,async()=>'taken over',{busy,waitMs:0}),'taken over');
});

test('a live owner is waited for, then named; only one that stopped touching its lock loses it',async t=>{
  const path=join(await temporary(t),'.lock'),order=[];
  let first;const started=new Promise(done=>{first=withLock(path,async()=>{done();await new Promise(r=>setTimeout(r,300));order.push('first');},{busy});});
  await started;
  const refused=await fails(()=>withLock(path,async()=>1,{busy,waitMs:0}));
  assert.match(refused.message,new RegExp(`Process ${process.pid} holds `));assert.equal(refused.problem.code,'project-busy');
  await withLock(path,async()=>{order.push('second');},{busy});await first;assert.deepEqual(order,['first','second']);
  // The process number is in use, but nothing has touched the lock for an hour: the number now belongs to something else.
  await writeFile(path,JSON.stringify({pid:process.pid,at:0}));const old=new Date(Date.now()-3600_000);await utimes(path,old,old);
  assert.equal(await withLock(path,async()=>'taken over',{busy,waitMs:0}),'taken over');
});

test('every project lock left by a killed command is taken over',async t=>{
  const {proposeDesign,designStatus}=await import('../scripts/lib/design-session.mjs'),{addSupplied}=await import('../scripts/lib/assets.mjs');
  const {compileCompositionFile}=await import('../scripts/lib/compose-file.mjs'),{initWorkspace,buildWorkspace}=await import('../scripts/lib/workspace.mjs'),{prepareReview}=await import('../scripts/lib/slide-review.mjs');
  const dir=await temporary(t),old=new Date(Date.now()-3600_000);
  // Left empty, by an older version; and named, by this one.
  const leave=async(path,text)=>{await writeFile(path,text);await utimes(path,old,old);};
  for(const [name,text] of [['empty',''],['named',JSON.stringify({pid:dead,at:Date.now()})]]){
    const root=join(dir,name);await mkdir(root);await proposeDesign({project:root,plan:await read('proposal')});
    await leave(join(root,'.harness-slides/design/.lock'),text);
    await proposeDesign({project:root,plan:await read('proposal'),expected:(await designStatus(root)).revision});
    const picture=join(root,'chart.png'),{encodePng}=await import('../scripts/lib/contact-sheet.mjs');await writeFile(picture,encodePng({width:2,height:2,rgb:Buffer.alloc(12,9)}));
    await leave(join(root,'.harness-slides/assets.lock'),text);
    assert.match((await addSupplied({file:picture,project:root,id:'chart_one',alt:'A chart',source:'Invented'})).status,/recorded/);
    const source=join(root,'composition.json'),project=join(root,'deck');await writeFile(source,JSON.stringify({version:1,title:'Locks',slides:[{id:'slide_one',title:'One part waits for another',sources:['notes'],notes:'Say it.',canvas:{type:'stack',direction:'row',gap:'wide',children:[{type:'box',id:'first_box',text:'First'},{type:'box',id:'second_box',text:'Second'}]}}]}));await mkdir(project);
    await leave(join(project,'.project-lock'),text);
    await compileCompositionFile({file:source,project,output:join(project,'compiled')});
    const scene=JSON.parse(await readFile(join(project,'compiled','scene.json'),'utf8')),workspace=join(root,'workspace');
    await initWorkspace({root:workspace,scene,format:'pptx'});
    await leave(join(workspace,'.workspace-lock'),text);await buildWorkspace({root:workspace});
    const review=join(root,'review'),slides=[{id:'slide_one',hidden:false,image:'chart.png'}];await mkdir(review);
    await writeFile(join(root,'previews.json'),JSON.stringify({presentationId:'deck',revision:'1',renderer:'fixture',expectedSlideCount:1,slides}));
    await leave(join(review,'.review-lock'),text);
    assert.equal((await prepareReview({previews:join(root,'previews.json'),output:review})).slides,1);
    for(const path of ['.harness-slides/design/.lock','.harness-slides/assets.lock','deck/.project-lock','workspace/.workspace-lock','review/.review-lock'])assert.equal(existsSync(join(root,path)),false,path);
  }
});

test('a stopped command ends its tools and leaves no lock or temporary folder',{skip:process.platform==='win32'&&'POSIX signals'},async t=>{
  for(const signal of ['SIGTERM','SIGINT']){
    const dir=await temporary(t),lock=join(dir,'.lock'),script=join(dir,'work.mjs');
    await writeFile(script,`import {withLock,exec,temporaryFolder,removeOnStop} from ${JSON.stringify(common)};import {mkdirSync} from 'node:fs';
      await withLock(${JSON.stringify(lock)},async()=>{const made=await temporaryFolder('harness-stop-'),stage=${JSON.stringify(join(dir,'stage'))};mkdirSync(stage);removeOnStop(stage);
        const tool=exec(process.execPath,['-e','setInterval(()=>{},1000)']);console.log(JSON.stringify({made,tool:tool.child.pid}));await tool;},{busy:'busy'});`);
    const child=spawn(process.execPath,[script],{stdio:['ignore','pipe','ignore']}),exit=once(child,'exit'),[line]=await once(child.stdout,'data'),{made,tool}=JSON.parse(line);
    assert.ok(existsSync(lock)&&existsSync(made)&&existsSync(join(dir,'stage')));
    child.kill(signal);const [code,by]=await exit;assert.ok(by===signal||code!==0,`${code} ${by}`);
    assert.deepEqual([lock,made,join(dir,'stage')].filter(existsSync),[]);assert.throws(()=>process.kill(tool,0),/ESRCH/);
  }
});
