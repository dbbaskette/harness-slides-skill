// Host-neutral checkpoints. Only actual human responses may populate production replies.
import {mkdir,lstat,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,canonicalDigest,regularInside,recordedPath,recordedLocation,withLock} from './common.mjs';
import {validateSlideDecision} from './slide-decisions.mjs';
import {refuse,refuseAll} from './refusals.mjs';
const text=(v)=>typeof v==='string'&&v.trim()&&v.length<=20000;
const fields=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const recordPath='.harness-slides/design/session.json';
const list=(v,max)=>Array.isArray(v)&&v.length>0&&v.length<=max&&v.every(text);
const squash=v=>v.toLowerCase().replace(/\s+/g,' ').trim();
const kinds=['icon','supplied','generated','screenshot','chart'];
const slideKeys={1:['id','title','sources','intent','visibleText','composition','asset'],2:['id','title','sources','intent','visibleText','composition','asset','objectives','copy','qualifications','notes']};
// The approved visible text of a schema-2 slide: the focal statement when it is not a point's label, the points, the caveat, the source.
export function renderCopy(copy){
  const lines=[];if(copy.focal!==undefined&&!copy.points.some(p=>p.label===copy.focal))lines.push(copy.focal);
  for(const p of copy.points)lines.push(p.label!==undefined&&p.text!==undefined?`${p.label}: ${p.text}`:p.label??p.text);
  if(copy.caveat!==undefined)lines.push(copy.caveat);if(copy.source!==undefined)lines.push(`Source: ${copy.source}`);
  return lines.join('\n');
}
const validCopy=c=>fields(c,['points','focal','caveat','source'])&&Array.isArray(c.points)&&c.points.length<=12&&(c.points.length>0||c.focal!==undefined)&&c.points.every(p=>fields(p,['label','text'])&&(p.label!==undefined||p.text!==undefined)&&[p.label,p.text].every(x=>x===undefined||text(x)))&&['focal','caveat','source'].every(k=>c[k]===undefined||text(c[k]));
// An icon candidate's ref is a free name, or with refType library-id the brand icon library ID, in the form assets icon takes.
const refOk=x=>x.refType===undefined||x.refType==='name'||x.refType==='library-id'&&x.kind==='icon'&&/^[\w.-]{1,80}$/.test(x.ref);
const validCandidates=c=>Array.isArray(c)&&c.length>0&&c.length<=12&&new Set(c.map(x=>x?.assetId)).size===c.length&&c.every(x=>fields(x,['assetId','kind','ref','refType','concept','alt','status'])&&/^[\w.:-]{1,128}$/.test(x.assetId??'')&&kinds.includes(x.kind)&&text(x.ref)&&refOk(x)&&text(x.concept)&&(x.alt===undefined||text(x.alt))&&['resolved','pending'].includes(x.status));
// Returns the plan as stored: a schema-2 slide given copy gains the visibleText rendered from it. Schema 1 is returned unchanged.
export function validateDesignProposal(plan){
  if(!fields(plan,['schema','title','scope','slides'])||![1,2].includes(plan.schema)||!text(plan.title)||!['new','redesign'].includes(plan.scope)||!Array.isArray(plan.slides)||!plan.slides.length||plan.slides.length>100)throw refuse('Design proposal needs schema:1 or 2, title, scope:new|redesign and 1–100 slides',{code:'invalid-proposal'});
  const ids=new Set(),slides=[];
  for(const s of plan.slides){
    const at={code:'invalid-proposal',slide:typeof s?.id==='string'?s.id:null},copy=plan.schema===2&&s?.copy!==undefined;
    if(!fields(s,slideKeys[plan.schema])||!/^[_a-zA-Z][\w-]{4,63}$/.test(s.id??'')||ids.has(s.id)||!text(s.title)||!(copy||text(s.visibleText))||!text(s.composition)||!Array.isArray(s.sources)||!s.sources.length||s.sources.some(x=>!text(x)))throw refuse('Each design slide needs a unique ID, title, visible copy, composition and source/brief IDs',at);
    ids.add(s.id);try{validateSlideDecision(s.intent,s.sources,{required:true});}catch(error){throw refuse(error.message,at);}
    if(!fields(s.asset,plan.schema===2?['description','disposition','reason','candidates']:['description','disposition','reason'])||!text(s.asset.description)||!['selected','not-needed','unavailable'].includes(s.asset.disposition)||!text(s.asset.reason))throw refuse('Describe a specific asset candidate or construction and its selected/not-needed/unavailable decision',at);
    if(plan.schema===2){
      if(s.objectives!==undefined&&!list(s.objectives,20))throw refuse(`${s.id}: objectives are 1–20 objective IDs`,at);
      if(s.qualifications!==undefined&&!list(s.qualifications,20))throw refuse(`${s.id}: qualifications are 1–20 pieces of wording the copy must keep`,at);
      if(s.notes!==undefined&&!text(s.notes))throw refuse(`${s.id}: notes are presenter notes, or omitted`,at);
      if(copy&&!validCopy(s.copy))throw refuse(`${s.id}: copy is {points:[{label?,text?}],focal?,caveat?,source?} with at most 12 points and something to show`,at);
      if(copy&&s.visibleText!==undefined&&s.visibleText!==renderCopy(s.copy))throw refuse(`${s.id}: visibleText differs from the text rendered from copy; send copy alone`,{...at,code:'copy-mismatch'});
      if(s.asset.candidates!==undefined&&!validCandidates(s.asset.candidates))throw refuse(`${s.id}: each asset candidate needs a unique assetId, kind ${kinds.join('|')}, ref, concept, optional alt and status resolved|pending; refType library-id is for an icon whose ref is a brand icon library ID`,at);
    }
    const visible=copy?renderCopy(s.copy):s.visibleText;
    for(const q of s.qualifications??[])if(!squash(visible).includes(squash(q)))throw refuse(`${s.id}: the qualification "${q}" does not appear in the slide copy`,{...at,code:'copy-qualification-missing'});
    if(s.asset.disposition!=='selected'&&['icon','sourced-image','generated-art'].includes(s.intent.visual.family)){
      const candidate=s.asset.candidates?.find(x=>x.status==='pending')??s.asset.candidates?.[0];
      throw refuse('An unresolved asset cannot be the selected visual; propose an explicit fallback for approval',{...at,code:'asset-unresolved',asset:candidate?.assetId,fallback:{proposal:`A native diagram (visual family "diagram") showing "${candidate?.concept??s.asset.description}" in place of the unresolved asset`}});
    }
    slides.push(copy&&s.visibleText===undefined?{...s,visibleText:visible}:s);
  }
  return plan.schema===2?{...plan,slides}:plan;
}
async function directory(path){const s=await lstat(path);if(!s.isDirectory()||s.isSymbolicLink())throw new Error('Design state needs real directories');}
async function locked(project,action){
  project=resolve(project);await directory(project);
  for(const name of ['.harness-slides','.harness-slides/design']){const path=join(project,name);await mkdir(path,{recursive:true,mode:0o700});await directory(path);}
  const dir=join(project,'.harness-slides/design');
  return withLock(join(dir,'.lock'),()=>action(project,dir),{busy:'Another design command is running in this project',code:'design-busy'});
}
async function readSession(project){
  const value=JSON.parse(await readFile(await regularInside(project,recordPath),'utf8'));
  // A revision is the canonical digest of the plan; one written before canonical digests is the digest of the plan as stored.
  if(value.schema!==1||value.tool!=='harness-slides-design'||![canonicalDigest(value.plan),digest(value.plan)].includes(value.revision))throw new Error('Design state changed outside the checkpoint; recover the proposal');
  validateDesignProposal(value.plan);
  // An approval written before canonical digests is bound to its slide's key order. It is rebound when its slide is unchanged,
  // so a later proposal that reorders keys keeps it; the next write stores the canonical binding.
  for(const s of value.plan.slides){const a=value.approvals?.[s.id];if(a&&a.binding===legacyBinding(value,s))a.binding=binding(value,s);}
  // The session names files relative to the project. One written before that named its project and kept absolute paths:
  // those inside it are rebased, so it reads after a move too, and the next write stores them relative.
  if(typeof value.project==='string'){
    const old=value.project;delete value.project;
    if(value.rendered){const rebase=p=>recordedPath(old,p,old);value.rendered.review=rebase(value.rendered.review);value.rendered.images=Object.fromEntries(Object.entries(value.rendered.images).map(([id,p])=>[id,rebase(p)]));}
  }
  return value;
}
async function save(project,dir,value){
  const target=join(project,recordPath);try{await regularInside(project,recordPath);}catch(e){if(e.code!=='ENOENT')throw e;}
  const temp=join(dir,`${randomUUID()}.tmp`);
  try{await writeFile(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});await rename(temp,target);}finally{await rm(temp,{force:true});}
  return statusOf(value,project);
}
// Presenter notes are not approved copy: changing them keeps a slide's approval.
const bound=(session,{notes:_,...s})=>[session.plan.title,session.plan.scope,session.plan.slides.map(x=>x.id),s];
const binding=(session,s)=>canonicalDigest(bound(session,s)),legacyBinding=(session,s)=>digest(bound(session,s));
function pending(session){return session.plan.slides.filter(s=>session.approvals[s.id]?.binding!==binding(session,s));}
const findingsOn=(session,ids)=>(session.rendered?.findings??[]).filter(f=>ids.includes(f.slide));
// The rendered review a question rests on, checked again. A deck presented with findings stays current only while its assessment leaves exactly those unresolved.
async function checkRendered(project,session,message){
  const {verifyReview,reviewFindings}=await import('./slide-review.mjs');
  const record=await verifyReview(recordedLocation(project,session.rendered.review)),accepted=session.rendered.findings;
  const creative=accepted?.length?Boolean(record.creativeAssessment)&&canonicalDigest(reviewFindings(record))===canonicalDigest(accepted):record.creativeReviewComplete;
  if(record.revision!==session.rendered.revision||record.creativeQuality?.revision!==session.rendered.qualityRevision||!record.visualReviewComplete||!creative)throw new Error(message);
}
const renderedBinding=(revision,qualityRevision,images,findings)=>digest(findings?.length?[revision,qualityRevision,images,findings]:[revision,qualityRevision,images]);
function questionFor(session){
  if(session.awaitingRevision)return null;
  const phase=pending(session).length?'design':'rendered';
  if(phase==='rendered'&&!session.rendered)return null;
  const left=phase==='design'?pending(session):session.plan.slides.filter(s=>!session.rendered.approved.includes(s.id));
  if(!left.length)return null;
  const ids=(session.mode==='guided'?left.slice(0,1):left).map(s=>s.id);
  const revision=phase==='design'?session.revision:session.rendered.binding,titles=ids.map(id=>session.plan.slides.find(s=>s.id===id).title).join('; ');
  // Batch mode is one question about every pending design, for an approver who answers the plan as a whole.
  const batch=session.mode==='batch'&&phase==='design',whole=ids.length===session.plan.slides.length;
  // A deck presented with its findings asks about them: the person approves these slides as they stand, with what remains listed.
  const findings=phase==='rendered'?findingsOn(session,ids):[],n=findings.length;
  return {id:digest([phase,session.revision,revision,ids]),phase,revision,planRevision:session.revision,slides:ids,
    prompt:batch?`Approve ${whole?'the whole design plan':'the remaining designs'} (${titles}), or request changes?`:phase==='design'?`Approve the proposed design for ${titles}, or request changes?`:n?`Approve the rendered slides for ${titles} as they stand, with ${n} unresolved finding${n===1?'':'s'} listed in findings, or request revisions?`:`Approve the rendered slides for ${titles}, or request revisions?`,
    options:batch?[whole?'Approve the whole plan':'Approve these designs','Request changes']:phase==='design'?['Approve this design','Change this design','Review remaining designs together']:[n?'Approve these slides with the findings listed':'Approve these slides','Request revisions','Review remaining slides together'],
    ...(n?{findings}:{}),wait:true,rule:'Use an available native question tool; otherwise ask in chat. Async return, defaults and elapsed time are not approval.'};
}
function statusOf(session,project){
  const waiting=pending(session),question=questionFor(session);
  return {project,revision:session.revision,mode:session.mode,buildAllowed:!waiting.length&&!session.awaitingRevision,pending:waiting.map(s=>s.id),
    status:session.awaitingRevision?'revision requested':waiting.length?'awaiting design approval':!session.rendered?'design approved; build permitted':session.rendered.waived?'rendered user review explicitly waived':session.rendered.approved.length===session.plan.slides.length?'rendered user review approved':'awaiting rendered user review',
    feedback:session.feedback,question,slides:question?.phase==='design'?session.plan.slides.filter(s=>question.slides.includes(s.id)).map((s,i)=>({number:session.plan.slides.findIndex(x=>x.id===s.id)+1,...s})):question?.slides.map(id=>({id,image:recordedLocation(project,session.rendered.images[id])}))??[],
    renderedRevision:session.rendered?.revision??null,renderedReview:session.rendered?recordedLocation(project,session.rendered.review):null,renderedFindings:session.rendered?.findings??[],renderedAcceptance:Boolean(session.rendered&&(session.rendered.waived||session.rendered.approved.length===session.plan.slides.length))};
}
export async function proposeDesign({project,plan,expected,mode,brand}){
  if(mode!==undefined&&!['guided','batch'].includes(mode))throw refuse('Choose the question mode guided or batch; autonomy is the person\'s answer, not a proposal option',{code:'invalid-proposal'});
  plan=validateDesignProposal(plan);
  // With a brand, each icon candidate named by library ID must be a native icon in the brand's library.
  if(brand){
    const contract=JSON.parse(await readFile(brand,'utf8')),{checkBrandSources}=await import('./brand-contract.mjs'),{candidateIconProblems}=await import('./assets.mjs');await checkBrandSources(contract);
    const problems=await candidateIconProblems(plan.slides,contract);
    if(problems.length)throw refuseAll(problems.length===1?problems[0].detail:`${problems.length} icon candidates to fix:\n${problems.map(p=>p.detail).join('\n')}`,problems);
  }
  return locked(project,async(root,dir)=>{
    let old;try{old=await readSession(root);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(old&&expected!==old.revision)throw new Error(`Design revision changed; use the current expected revision (--expected ${old.revision})`);
    if(!old&&expected)throw new Error('No existing design revision');
    // The same content sent back in another key order is unchanged: it keeps the stored plan and its revision.
    if(old&&canonicalDigest(old.plan)===canonicalDigest(plan))plan=old.plan;
    const revision=old?.plan===plan?old.revision:canonicalDigest(plan),session={schema:1,tool:'harness-slides-design',plan:structuredClone(plan),revision,mode:mode??old?.mode??'guided',approvals:old?.approvals??{},feedback:old?.feedback??[],responses:old?.responses??[],rendered:old?.revision===revision?old.rendered:null,waiveRendered:old?.waiveRendered??false};
    // An unchanged resubmission is not a fix or approval of requested revisions.
    if(old?.awaitingRevision&&old.revision===revision)session.awaitingRevision=true;
    if(old?.revision!==revision){session.waiveRendered=false;session.responses.push({kind:'proposal',revision,at:new Date().toISOString()});}
    if(old&&mode&&old.mode!==mode)session.responses.push({kind:'mode',mode,at:new Date().toISOString()});
    return save(root,dir,session);
  });
}
export async function designStatus(project){project=resolve(project);const session=await readSession(project);if(session.rendered)await checkRendered(project,session,'Rendered review changed; present current output before user approval');return statusOf(session,project);}
// Where authored slide IDs leave the approved order. A deck starts at the first approved slide and ends at the last;
// a section starts wherever its first slide is approved and may end early. Null when they follow it.
function orderProblem(planIds,slideIds,section){
  const start=section?planIds.indexOf(slideIds[0]):0;
  if(start<0)return {slide:slideIds[0],why:`${slideIds[0]} is not in the approved design`};
  for(let i=0;i<Math.max(slideIds.length,section?0:planIds.length-start);i++){
    const want=planIds[start+i],got=slideIds[i];if(got===want)continue;
    if(got===undefined)return {slide:want,why:`approved slide ${want} is missing at the end`};
    const at=planIds.indexOf(got);if(at<0)return {slide:got,why:`${got} is not in the approved design`};
    if(want===undefined||at<start+i||slideIds.includes(want))return {slide:got,why:`${got} is out of the approved order${want?`; ${want} comes next`:''}`};
    return {slide:want,why:`approved slide ${want} is missing before ${got}`};
  }
  return null;
}
export async function getApprovedDesign(project,{revision,slideIds,section=false}={}){
  const session=await readSession(resolve(project));
  if(revision&&session.revision!==revision)throw new Error('Approved design revision changed; recheck the proposal');
  const waiting=session.awaitingRevision?(session.feedback.at(-1)?.slides??[]).map(slide=>({code:'design-revision-requested',slide})):pending(session).map(s=>({code:'design-awaiting-approval',slide:s.id}));
  if(waiting.length||session.awaitingRevision)throw refuseAll('Awaiting design approval; show the proposed slide(s) and wait for an actual user response before building',waiting.length?waiting:[{code:'design-revision-requested'}]);
  const problem=slideIds&&orderProblem(session.plan.slides.map(s=>s.id),slideIds,section);
  if(problem)throw refuse(`${section?'The section\'s':'Authored'} slide IDs/order differ from the approved design: ${problem.why}`,{code:'design-mismatch',slide:problem.slide});
  return {plan:session.plan,revision:session.revision};
}
export async function respondDesign({project,reply}){
  if(!fields(reply,['questionId','planRevision','decision','feedback','waiveRendered'])||!text(reply.feedback)||typeof reply.waiveRendered!=='undefined'&&typeof reply.waiveRendered!=='boolean')throw new Error('Record the actual user response text, questionId, planRevision and decision');
  return locked(project,async(root,dir)=>{
    const session=await readSession(root),question=questionFor(session);
    if(question?.phase==='rendered')await checkRendered(root,session,'Rendered review changed; present current output');
    if(!question||reply.questionId!==question.id||reply.planRevision!==session.revision)throw new Error('Question or design revision changed; do not apply a stale/default response');
    if(!['approve','revise','batch','approve-remaining','autonomous'].includes(reply.decision))throw new Error('Unknown design response');
    if(reply.decision==='autonomous'&&question.phase!=='design')throw new Error('Autonomy is chosen before construction; approve or revise rendered output');
    if(reply.waiveRendered&&!(question.phase==='design'&&['autonomous','approve-remaining'].includes(reply.decision)))throw new Error('Only explicit whole-plan/autonomous authorization can waive the rendered checkpoint');
    // Approving remaining slides must not accept findings the person was not shown.
    const unshown=question.phase==='rendered'&&reply.decision==='approve-remaining'?(session.rendered.findings??[]).filter(f=>!question.slides.includes(f.slide)&&!session.rendered.approved.includes(f.slide)):[];
    if(unshown.length)throw refuse(`Approving the remaining slides would accept findings the person has not been shown (${[...new Set(unshown.map(f=>f.slide))].join(', ')}). Ask about the remaining slides together, with their findings`,{code:'invalid-response'});
    const accepted=question.phase==='rendered'&&['approve','approve-remaining'].includes(reply.decision)?findingsOn(session,reply.decision==='approve-remaining'?session.plan.slides.map(s=>s.id):question.slides):[];
    session.responses.push({...reply,phase:question.phase,slides:question.slides,...(accepted.length?{acceptedFindings:accepted}:{}),at:new Date().toISOString()});
    if(reply.decision==='batch')session.mode='batch';
    else if(reply.decision==='revise'){
      session.feedback.push({phase:question.phase,slides:question.slides,text:reply.feedback,revision:session.revision,renderRevision:session.rendered?.revision??null});session.awaitingRevision=true;
      for(const id of question.slides)delete session.approvals[id];session.rendered=null;session.waiveRendered=false;
    }else if(question.phase==='design'){
      const selected=['approve-remaining','autonomous'].includes(reply.decision)?session.plan.slides:session.plan.slides.filter(s=>question.slides.includes(s.id));
      for(const s of selected)session.approvals[s.id]={binding:binding(session,s),response:reply.feedback};
      if(reply.decision==='autonomous')session.mode='autonomous';
      session.waiveRendered=reply.waiveRendered??session.waiveRendered;
    }else{
      const selected=reply.decision==='approve-remaining'?session.plan.slides.map(s=>s.id):question.slides;
      session.rendered.approved=[...new Set([...session.rendered.approved,...selected])];
    }
    return save(root,dir,session);
  });
}
// acceptFindings presents a review whose assessment is complete but leaves findings unresolved. They are listed in the question,
// which is bound to them; only the person's answer approves the deck as it stands. A waived rendered checkpoint does not cover them.
export async function presentDesign({project,review,revision,acceptFindings=false}){
  return locked(project,async(root,dir)=>{
    const session=await readSession(root);await getApprovedDesign(root);
    review=resolve(review);const record=JSON.parse(await readFile(await regularInside(review,'review.json'),'utf8'));
    const findingsNext='Resolve the findings and review again, or put the deck to the person with its findings listed: design present --accept-findings';
    const unfinished=message=>refuse(message,{code:'rendered-review-stale',next:!record.creativeAssessment?'Record the assessment with review --assessment, then design present':acceptFindings?undefined:findingsNext});
    if(record.revision!==revision||!record.visualReviewComplete||record.designRevision!==session.revision||!record.designBinding)throw new Error('Present requires current pixel inspection and structured creative review bound to this design');
    if(!record.creativeReviewComplete&&!(acceptFindings&&record.creativeAssessment))throw unfinished('Present requires current pixel inspection and structured creative review bound to this design');
    const {verifyReview,reviewFindings}=await import('./slide-review.mjs');await verifyReview(review,record);
    if(!record.visualReviewComplete||!record.creativeReviewComplete&&!(acceptFindings&&record.creativeAssessment))throw unfinished('Present requires verified pixel and creative receipts');
    const findings=record.creativeReviewComplete?[]:reviewFindings(record);
    const images={};for(const slide of record.slides){const id=record.designBinding.find(x=>x.nativeId===slide.id)?.planId;if(!id||images[id])throw new Error('Rendered slides must map once to the approved design');images[id]=recordedPath(root,join(review,slide.image),root);}
    if(Object.keys(images).length!==session.plan.slides.length)throw new Error('Rendered coverage differs from the approved plan');
    // The same render presented again keeps its approvals. Compared by content, so a session migrated from absolute paths still matches.
    const renderBinding=renderedBinding(revision,record.creativeQuality.revision,images,findings),current=session.rendered&&renderedBinding(session.rendered.revision,session.rendered.qualityRevision,session.rendered.images,session.rendered.findings);
    if(current!==renderBinding)session.rendered={revision,binding:renderBinding,qualityRevision:record.creativeQuality.revision,review:recordedPath(root,review,root),images,approved:[],waived:findings.length?false:session.waiveRendered,...(findings.length?{findings}:{})};
    return save(root,dir,session);
  });
}

// A section is a contiguous run of approved slides, declared by the caller; without it the scene must be the whole deck.
export async function requireSceneDesign(scene,project,revision,{section=false}={}){
  const creative=scene.slides.some(s=>s.intent);
  if(!project){if(creative)throw refuse('New creative authoring needs --design-project and actual design approval',{code:'design-missing',next:'Pass --design-project with the project whose design the person approved'});return null;}
  const ids=scene.slides.map(s=>s.id),approved=await getApprovedDesign(project,{revision,slideIds:ids,section});
  const byId=new Map(approved.plan.slides.map(s=>[s.id,s])),problems=[];
  for(const s of scene.slides){
    const want=byId.get(s.id);
    if(s.title!==want.title)problems.push({code:'design-mismatch',slide:s.id,detail:`${s.id}: its title differs from the approved design; revise the proposal before construction`});
    else if(s.intent&&canonicalDigest(s.intent)!==canonicalDigest(want.intent))problems.push({code:'design-mismatch',slide:s.id,detail:`${s.id}: its intent differs from the approved design; revise the proposal before construction`});
  }
  if(problems.length)throw refuseAll(problems.length===1?problems[0].detail:`${problems.length} slides differ from the approved design:\n${problems.map(p=>p.detail).join('\n')}`,problems);
  return {...approved,scope:section?'section':'deck',slides:ids};
}
// The stored plan, read-only: the proposal while it waits for approval, the approved plan once it has it.
export async function designPlan(project){return (await readSession(resolve(project))).plan;}
// For a refusal: the current revision when the record is readable, otherwise null.
export async function designRevisionOf(project){try{return (await readSession(resolve(project))).revision;}catch{return null;}}
