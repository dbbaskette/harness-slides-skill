// Only read the tail written during this task. Never persist transcript text, paths or session IDs.
import {lstat, mkdir, open, readFile, readdir, realpath, rename, rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {hash, regularInside, saveJson, withLock} from './common.mjs';

const stages=['analysis','design','assets','build','review','corrections','delivery'];
const count=n=>Number.isSafeInteger(n)&&n>=0;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBytes=32*1024*1024;
const validStage=s=>{if(!stages.includes(s))throw new Error('Choose --stage '+stages.join('|'));};

// Locate only the file for the host-provided current session. Never select by recency.
async function session(env){
  if(env.HARNESS_SLIDES_USAGE==='off')return null;
  const claude=env.CLAUDE_CODE_SESSION_ID, codex=env.CODEX_THREAD_ID;
  if(uuid.test(claude)){
    const root=join(env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude'),'projects');
    for(const dir of await readdir(root,{withFileTypes:true})){
      if(!dir.isDirectory())continue;
      const file=join(root,dir.name,claude+'.jsonl');
      if(await lstat(file).then(s=>s.isFile(),()=>false))return {file,provider:'claude'};
    }
  }else if(uuid.test(codex)&&codex[14]==='7'){
    // The first 48 bits of a UUIDv7 are the creation time. Allow for local time zone boundaries.
    const ms=parseInt(codex.replaceAll('-','').slice(0,12),16);
    for(const delta of [0,-86400000,86400000]){
      const day=new Date(ms+delta).toISOString().slice(0,10).split('-');
      const dir=join(env.CODEX_HOME||join(homedir(),'.codex'),'sessions',...day);
      const file=(await readdir(dir).catch(()=>[])).find(n=>n.startsWith('rollout-')&&n.endsWith('-'+codex+'.jsonl'));
      if(file)return {file:join(dir,file),provider:'codex'};
    }
  }
  return null;
}

// Input includes cached reads and writes. Reasoning is already part of Codex output.
function entry({provider,id,input,output,cacheRead=0,cacheWrite=0,total=input+output}){
  if(!['claude','codex','gemini','other'].includes(provider)||typeof id!=='string'||!id||id.length>256||
      ![input,output,cacheRead,cacheWrite,total].every(count)||cacheRead+cacheWrite>input||total<input+output)
    throw new Error('Invalid usage event. Supply a provider, unique request ID and nonnegative token counts.');
  return {key:hash(provider+':'+id),provider,input,output,cacheRead,cacheWrite,total};
}
function fromLog(provider,row,sessionKey){
  if(provider==='claude'&&row?.type==='assistant'&&row.message?.usage){
    const u=row.message.usage,cacheRead=u.cache_read_input_tokens??0,cacheWrite=u.cache_creation_input_tokens??0;
    return entry({provider,id:row.message.id,input:u.input_tokens+cacheRead+cacheWrite,output:u.output_tokens,cacheRead,cacheWrite});
  }
  if(provider==='codex'&&row?.payload?.type==='token_count'){
    const info=row.payload.info,u=info?.last_token_usage,total=info?.total_token_usage?.total_tokens;
    if(!u||!count(total))return;
    // Rate limit notifications can replay the same cumulative position.
    return entry({provider,id:sessionKey+':'+total,input:u.input_tokens,cacheRead:u.cached_input_tokens,output:u.output_tokens,total:u.total_tokens});
  }
}

function add(state,stage,event,fromSession=false){
  const prior=state.events.find(e=>e.key===event.key);
  if(!prior)state.events.push({stage,...event});
  // Claude may emit several content blocks with the same message ID and growing output.
  else if(fromSession&&event.provider==='claude'&&prior.input===event.input&&prior.cacheRead===event.cacheRead&&prior.cacheWrite===event.cacheWrite){
    if(event.output>prior.output)Object.assign(prior,event);
  }
  else if(prior.total!==event.total||prior.input!==event.input||prior.output!==event.output||
    prior.cacheRead!==event.cacheRead||prior.cacheWrite!==event.cacheWrite)throw new Error('Conflicting usage for one request ID');
}
async function checkpoint(state,env){
  const old=state.cursor, stage=state.active?.stage;
  state.cursor=null;
  let fd;
  try{
    const source=await session(env);
    if(!source)return 'unavailable';
    fd=await open(source.file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const {size,dev,ino}=await fd.stat().then(s=>{if(!s.isFile())throw Error();return s;});
    const key=hash(source.file+':'+dev+':'+ino);
    state.cursor={key,offset:size};
    if(!stage)return source.provider;
    if(old?.key!==key||!count(old.offset)||size<old.offset||size-old.offset>maxBytes)return 'gap';
    if(size===old.offset)return source.provider;
    const bytes=Buffer.alloc(size-old.offset);
    const result=await fd.read(bytes,0,bytes.length,old.offset);
    if(result.bytesRead!==bytes.length)return 'gap';
    const end=bytes.lastIndexOf(10)+1;
    state.cursor.offset=old.offset+end;
    let status=end===bytes.length?source.provider:'gap';
    for(const line of bytes.toString('utf8',0,end).split('\n')){
      if(!line.trim())continue;
      try{
        const e=fromLog(source.provider,JSON.parse(line),key);
        if(e)add(state,stage,e,true);
      }catch{status='gap';}
    }
    return status;
  }catch{return 'unavailable';}
  finally{await fd?.close();}
}

function sum(events){
  if(!events.length)return null;
  const totals={input:0,output:0,cacheRead:0,cacheWrite:0,total:0};
  for(const e of events)for(const k of Object.keys(totals)){
    totals[k]+=e[k];
    if(!count(totals[k]))throw new Error('Invalid usage totals');
  }
  return totals;
}
function summary(state){
  const {intervals,events,missing,slides}=state;
  const totals=sum(events), byStage=[];
  for(const stage of stages){
    const spans=intervals.filter(i=>i.stage===stage), rows=events.filter(e=>e.stage===stage);
    const gaps=missing.filter(m=>m.stage===stage).length;
    if(!spans.length&&!rows.length&&!gaps)continue;
    byStage.push({stage,visits:spans.length,elapsedMs:spans.reduce((a,i)=>a+i.ms,0),tokens:sum(rows),
      missingRequests:gaps,unmeasuredIntervals:spans.filter(i=>i.gap).length});
  }
  const providers=Object.fromEntries([...new Set(events.map(e=>e.provider))].map(p=>[p,sum(events.filter(e=>e.provider===p))]));
  return {coverage:!totals?'unavailable':byStage.some(s=>!s.tokens||s.missingRequests||s.unmeasuredIntervals)?'partial':'observed',
    tokens:totals,providers,byStage,slides,perSlide:slides&&totals?Math.round(totals.total/slides):null,
    elapsedMs:byStage.reduce((n,s)=>n+s.elapsedMs,0),reviewPasses:byStage.find(s=>s.stage==='review')?.visits??0};
}

// One ledger per guidance task, outside the signed guidance and immutable build records.
export async function usage(action,{project,task,stage,slides,file,events,missingId},{env=process.env,now=Date.now}={}){
  if(!/^[a-f0-9]{32}$/.test(task??''))throw new Error('Provide --task with the 32-character guidance task ID');
  if(!['stage','record','report'].includes(action))throw new Error('Unknown usage action');
  if(action!=='report')validStage(stage);
  if(slides!==undefined&&(!count(Number(slides))||Number(slides)<1))throw new Error('Provide a positive --slides count');
  const root=await realpath(project);
  let dir=root;
  for(const name of ['.harness-slides','usage',task]){
    dir=join(dir,name);
    await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await lstat(dir)).isDirectory())throw new Error('Usage requires real project directories');
  }
  const path=join(dir,'usage.json');
  return withLock(join(dir,'usage.lock'),async()=>{
    let state;
    try{
      const target=await regularInside(root,path);
      if((await lstat(target)).size>maxBytes)throw new Error('Usage ledger is too large');
      state=JSON.parse(await readFile(target,'utf8'));
      if(state.schema!==1||state.task!==task)throw new Error('Wrong usage ledger');
    }catch(e){
      if(e.code!=='ENOENT')throw e;
      state={schema:1,task,intervals:[],events:[],missing:[],active:null};
    }
    let host;
    if(action==='record'){
      if(file){
        const stat=await lstat(file);
        if(!stat.isFile()||stat.size>1024*1024)throw new Error('Use a regular usage file up to 1 MB');
        try{events=JSON.parse(await readFile(file,'utf8'));}catch{throw new Error('Invalid usage JSON');}
      }
      if(missingId){
        const key=hash(missingId);
        if(!state.missing.some(m=>m.key===key))state.missing.push({stage,key});
      }else{
        if(!Array.isArray(events)||!events.length)throw new Error('Provide an array of usage events');
        for(const e of events)add(state,stage,entry(e));
      }
    }else{
      const time=now(),before=state.events.length;
      if(state.active||action==='stage')host=await checkpoint(state,env);
      if(state.active){
        const {stage:prior,start}=state.active;
        state.intervals.push({stage:prior,ms:Math.max(0,time-start),gap:host==='gap'||host==='unavailable'||before===state.events.length});
      }
      state.active=action==='stage'?{stage,start:time}:null;
      if(!state.active)state.cursor=null;
      if(slides!==undefined)state.slides=Number(slides);
    }
    state.report=summary(state);
    const temp=join(dir,randomUUID()+'.tmp');
    try{await saveJson(temp,state);await rename(temp,path);}finally{await rm(temp,{force:true});}
    return action==='report'?{path,...state.report}:{stage,host,requests:state.events.length};
  },{busy:'Another process is updating usage'});
}
