import { mkdir, readFile, writeFile, rename, lstat, rm, readdir, copyFile } from 'node:fs/promises';
import { join, resolve, basename, extname } from 'node:path';
import { constants } from 'node:fs';
import {randomUUID} from 'node:crypto';
import { hash, digest, json, saveJson, regularInside, recordedPath, recordedLocation, mapLimit, removeOnStop, withLock } from './common.mjs';
import { validateScene, renderSceneHtml, coverage } from './scene.mjs';
import {changed} from './studio-edits.mjs';
import { compileGoogleScene, applyGoogleScene, googleSession } from './google-slides.mjs';
import {requireSceneDesign,designStatus} from './design-session.mjs';
import {auditSceneQuality,assessCritique,validateDesignReport} from './slide-quality.mjs';
import {verifyReview} from './slide-review.mjs';
import { renderPptxScene } from './pptx-render.mjs';

export async function loadWorkspace(root) {
  root=resolve(root); const s=await lstat(root);
  if(!s.isDirectory()||s.isSymbolicLink())throw new Error('Workspace must be a real directory');
  const manifest=await json(await regularInside(root,'workspace.json'));
  if(manifest.version!==1||manifest.tool!=='harness-slides'||!['google-slides','pptx'].includes(manifest.format))throw new Error('Not a Harness Slides workspace');
  const versions=await history(root);
  if(!versions.length)throw new Error('Workspace has no scene versions');
  const current=versions.at(-1),scene=await json(await regularInside(root,`versions/${current.id}/scene.json`));
  validateScene(scene);if(digest(scene)!==current.sceneDigest)throw new Error(`The current scene version (${current.id}) was changed outside the workspace, so it can no longer be trusted. Keep the changed files as they are, and restore or rebuild from an earlier intact version.`);
  // The manifest names its design project relative to the workspace when the workspace is inside it; an older one names it absolutely.
  return {root,manifest,current,scene,versions,designProject:manifest.designProject?recordedLocation(root,manifest.designProject):null};
}
export async function history(root) {
  const dir=join(root,'versions'),names=(await readdir(dir)).filter(s=>/^v\d{6}$/.test(s)).sort();
  return mapLimit(names,8,async (id,index)=>{
    const v=await json(await regularInside(root,`versions/${id}/version.json`));
    if(v.id!==id||v.number!==index+1)throw new Error('Version sequence is invalid');
    return v;
  });
}
async function lock(root,action) {
  return withLock(join(root,'.workspace-lock'),action,{busy:'Workspace is busy'});
}
async function version(root,scene,number,note) {
  const id=`v${String(number).padStart(6,'0')}`,dir=join(root,'versions',id);
  validateScene(scene);await mkdir(dir);
  const record={id,number,sceneDigest:digest(scene),note,createdAt:new Date().toISOString()};
  try{await saveJson(join(dir,'scene.json'),scene);await writeFile(join(dir,'preview.html'),renderSceneHtml(scene),{flag:'wx',mode:0o600});await saveJson(join(dir,'version.json'),record);}
  catch(error){await rm(dir,{recursive:true,force:true});throw error;}
  return record;
}
export async function initWorkspace({root,scene,format='google-slides',template,source,requiredSources=[],brand,brandContract,designReport,fonts,designProject,base=process.cwd()}) {
  validateScene(scene);const approvedDesign=await requireSceneDesign(scene,designProject);if(designReport?.schema===2&&!approvedDesign)throw new Error('Creative design report needs an approved design project');if(designReport)validateDesignReport(designReport,scene,{initial:true});root=resolve(root);scene=structuredClone(scene);
  if(!['google-slides','pptx'].includes(format))throw new Error('Choose google-slides or pptx');
  if(format==='google-slides'&&!template)throw new Error('Google workspaces need a native working-copy snapshot via --template. For a PowerPoint deck, pass --format pptx');
  if(!Array.isArray(requiredSources)||requiredSources.some(x=>typeof x!=='string'||!x.trim()))throw new Error('Required sources must be IDs');
  await mkdir(root); // Exclusive: never overlay a user directory.
  try {
    await mkdir(join(root,'inputs'));await mkdir(join(root,'versions'));
    const manifest={version:1,tool:'harness-slides',qualityPolicy:2,format,requiredSources,brand:brand??null};
    if(approvedDesign){manifest.designProject=recordedPath(root,designProject,designProject);manifest.designRevision=approvedDesign.revision;manifest.approvalPolicy=1;}
    manifest.assets={};
    for(const e of scene.slides.flatMap(s=>s.elements).filter(e=>e.type==='image'&&!/^https:\/\//.test(e.src))) {
      const path=resolve(base,e.src),s=await lstat(path),extension=extname(path).toLowerCase();
      if(!s.isFile()||s.isSymbolicLink()||s.size>20*1024*1024||!['.png','.jpg','.jpeg','.svg'].includes(extension))throw new Error('Use bounded PNG/JPEG/SVG image files');
      const bytes=await readFile(path),sha=hash(bytes),name=`inputs/images/${sha}${extension}`;
      await mkdir(join(root,'inputs','images'),{recursive:true});
      if(!manifest.assets[name])await writeFile(join(root,name),bytes,{flag:'wx',mode:0o600});
      manifest.assets[name]=sha;e.src=name;
    }
    if(brandContract){const {checkBrandSources}=await import('./brand-contract.mjs');await checkBrandSources(brandContract);if(brandContract.medium.kind!=='slides')throw new Error('Workspace needs a slide brand contract');manifest.brandContract='inputs/brand-contract.json';manifest.brandRevision=brandContract.revision;await saveJson(join(root,manifest.brandContract),brandContract);}
    if(designReport){manifest.designReport='inputs/design-report.json';manifest.designReportDigest=digest(designReport);await saveJson(join(root,manifest.designReport),designReport);}
    if(fonts){manifest.fonts='inputs/fonts.json';manifest.fontsDigest=digest(fonts);await saveJson(join(root,manifest.fonts),fonts);}
    if(template){manifest.template='inputs/template.json';const deck=await json(template);await saveJson(join(root,manifest.template),deck);manifest.templateDigest=digest(deck);}
    if(source){const name=basename(source);if(!/^[\w .-]+\.pptx$/i.test(name))throw new Error('Source must be PPTX');manifest.source=`inputs/${name}`;await copyFile(source,join(root,manifest.source),constants.COPYFILE_EXCL);manifest.sourceSha256=hash(await readFile(join(root,manifest.source)));}
    await saveJson(join(root,'workspace.json'),manifest);await version(root,scene,1,'Initial draft');
    return {root,format,version:'v000001',status:'draft',next:'workspace build'};
  }catch(error){await rm(root,{recursive:true,force:true});throw error;}
}
export async function saveScene({root,scene,expectedDigest,note='Scene edit'}) {
  root=resolve(root);return lock(root,async()=>{
    const w=await loadWorkspace(root);
    if(w.current.sceneDigest!==expectedDigest)throw changed('Scene changed since it was opened: someone saved a newer version first. Reload to see it, then make your edit again.');
    validateScene(scene);
    if(digest(scene)===expectedDigest)return {unchanged:true,...w.current};
    if(w.scene.mode==='redesign') {
      if(scene.mode!==w.scene.mode||JSON.stringify(scene.slides.map(s=>s.id))!==JSON.stringify(w.scene.slides.map(s=>s.id)))throw new Error('This redesign changes which slides there are or their order, and a redesign keeps the same slides in the same order. To add, remove or reorder slides, start a full rework instead.');
      const contents=s=>s.slides.map(p=>({title:p.title,notes:p.notes,sources:p.sources,content:p.elements.filter(e=>e.type==='text'||e.text||e.rows||e.series||e.src).map(e=>e.type==='table'?e.rows:e.type==='chart'?{series:e.series,source:e.source}:e.type==='image'?{src:e.src,alt:e.alt}:e.text)}));
      if(JSON.stringify(contents(scene))!==JSON.stringify(contents(w.scene)))throw new Error('This redesign changes slide content, and a redesign must retain content (only layout and styling change). To change the words, start a full rework instead.');
    }
    const approved=w.designProject?await requireSceneDesign(scene,w.designProject):null;
    const saved=await version(root,scene,w.current.number+1,note),designProject=w.designProject&&recordedPath(root,w.designProject,w.designProject);
    // A changed design revision is recorded; an absolute design project from an older manifest is made relative.
    if(approved&&(approved.revision!==w.manifest.designRevision||designProject!==w.manifest.designProject)){
      const temporary=join(root,`.workspace-design-update-${randomUUID()}.json`);
      try{await writeFile(temporary,JSON.stringify({...w.manifest,designProject,designRevision:approved.revision},null,2)+'\n',{flag:'wx',mode:0o600});await rename(temporary,join(root,'workspace.json'));}
      catch(error){await rm(join(root,'versions',saved.id),{recursive:true,force:true});throw error;}
      finally{await rm(temporary,{force:true});}
    }
    return saved;
  });
}
export async function restoreVersion({root,id,expectedDigest}) {
  if(!/^v\d{6}$/.test(id??''))throw new Error('Choose a version ID');
  const scene=await json(await regularInside(resolve(root),`versions/${id}/scene.json`));
  const record=await json(await regularInside(resolve(root),`versions/${id}/version.json`));
  if(record.id!==id||record.sceneDigest!==digest(scene))throw new Error('Saved version changed outside the workspace. Restore an intact version.');
  return saveScene({root,scene,expectedDigest,note:`Restored ${id} as a new version`});
}
export async function buildWorkspace({root,expectedDigest}) {
  root=resolve(root);return lock(root,async()=>{
    const w=await loadWorkspace(root),dir=join(root,'versions',w.current.id,'build');
    if(expectedDigest!==undefined&&w.current.sceneDigest!==expectedDigest)throw changed('The draft has changed. Reload before building.');
    if(w.designProject)await requireSceneDesign(w.scene,w.designProject,w.manifest.designRevision);
    const sourceCoverage=coverage(w.scene,w.manifest.requiredSources);
    if(!sourceCoverage.complete)throw new Error(`Missing required evidence: ${sourceCoverage.missing.join(', ')}`);
    let template,brandContract;
    if(w.manifest.brandContract){brandContract=await json(await regularInside(root,w.manifest.brandContract));if(brandContract.revision!==w.manifest.brandRevision)throw new Error('Pinned brand contract changed; create an explicit new brand handoff');const {checkBrandSources}=await import('./brand-contract.mjs');await checkBrandSources(brandContract);}
    if(w.manifest.template){template=await json(await regularInside(root,w.manifest.template));if(digest(template)!==w.manifest.templateDigest)throw new Error('Template snapshot changed after this workspace was created, so builds would no longer match it. Start a new workspace from the current template snapshot.');}
    if(w.manifest.source&&hash(await readFile(await regularInside(root,w.manifest.source)))!==w.manifest.sourceSha256)throw new Error('Original PPTX copy changed');
    for(const [file,sha] of Object.entries(w.manifest.assets??{}))if(hash(await readFile(await regularInside(root,file)))!==sha)throw new Error('Workspace asset changed; prepare a new immutable input');
    // A finished build is kept. build/ without its record was left by a build that was stopped, and is made again.
    if(await lstat(join(dir,'build.json')).then(()=>true,()=>false)){const {record}=await verifyLoadedBuild(w);return {root,build:dir,...record,status:'already built'};}
    for(const name of await readdir(join(root,'versions',w.current.id)))if(name==='build'||name.startsWith('.build-'))await rm(join(root,'versions',w.current.id,name),{recursive:true,force:true});
    // Compile first, then build in a folder of its own that takes its place only when it is complete.
    const plan=w.manifest.format==='google-slides'?compileGoogleScene(w.scene,template):null;
    const stage=join(root,'versions',w.current.id,'.build-'+randomUUID()),kept=removeOnStop(stage);await mkdir(stage);
    try {
      const artifacts={};
      if(plan){await saveJson(join(stage,'google-requests.json'),{requests:plan.requests,writeControl:plan.writeControl});artifacts['google-requests.json']=hash(await readFile(join(stage,'google-requests.json')));}
      else {await renderPptxScene(w.scene,join(stage,'deck.pptx'),{base:root,brand:brandContract});artifacts['deck.pptx']=hash(await readFile(join(stage,'deck.pptx')));}
      const quality=await auditSceneQuality(w.scene,{...await qualityInputs(w),artifactDigest:digest(artifacts)});
      await saveJson(join(stage,'quality-report.json'),quality);artifacts['quality-report.json']=hash(await readFile(join(stage,'quality-report.json')));
      const record={version:w.current.id,sceneDigest:w.current.sceneDigest,format:w.manifest.format,artifacts,sourceCoverage,findings:quality.findings,qualityRevision:quality.revision,limitations:plan?.limitations??[],status:'unreviewed draft'};
      await saveJson(join(stage,'build.json'),record);await rename(stage,dir);
      return {root,build:dir,...record};
    }finally{await rm(stage,{recursive:true,force:true});kept();}
  });
}
export async function verifiedBuild(root) {
  return verifyLoadedBuild(await loadWorkspace(root));
}
export async function workspacePowerPoint(w) {
  if (w.manifest.format !== 'pptx') throw new Error('This workspace has no PowerPoint build.');
  const {powerPoint} = await verifyLoadedBuild(w, true);
  if (!powerPoint) throw new Error('This version has no PowerPoint build.');
  return powerPoint;
}
async function verifyLoadedBuild(w, keepPowerPoint = false) {
  if(w.designProject)await requireSceneDesign(w.scene,w.designProject,w.manifest.designRevision);const dir=join(w.root,'versions',w.current.id,'build'),record=await json(await regularInside(w.root,`versions/${w.current.id}/build/build.json`));
  if(w.manifest.brandContract){const contract=await json(await regularInside(w.root,w.manifest.brandContract));if(contract.revision!==w.manifest.brandRevision)throw new Error('Pinned brand contract changed');const {checkBrandSources}=await import('./brand-contract.mjs');await checkBrandSources(contract);}
  if(record.sceneDigest!==w.current.sceneDigest||record.version!==w.current.id)throw new Error('Build does not match current scene');
  let powerPoint;
  for (const [name,sha] of Object.entries(record.artifacts)) {
    if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid build artifact name');
    const bytes = await readFile(await regularInside(dir,name));
    if (hash(bytes) !== sha) throw new Error('Built artifact changed; build a new version and review it');
    if (keepPowerPoint && name === 'deck.pptx') powerPoint = bytes;
  }
  await qualityInputs(w);
  if(record.artifacts['quality-report.json']){const quality=await json(await regularInside(dir,'quality-report.json'));for(const font of quality.fontEvidence??[])if(font.path&&hash(await readFile(font.path))!==font.sha256)throw new Error('Measured font changed; rebuild and review');}
  return {w,dir,record,...(keepPowerPoint ? {powerPoint} : {})};
}
async function qualityInputs(w){const result={policy:w.manifest.qualityPolicy??1};for(const [key,name] of [['designReport','designReportDigest'],['fonts','fontsDigest']])if(w.manifest[key]){const value=await json(await regularInside(w.root,w.manifest[key]));if(digest(value)!==w.manifest[name])throw new Error('Pinned quality input changed');result[key]=value;}return result;}
export async function workspaceQuality(root,slideId){
  let report,path=null,unbuilt=false;const w=await loadWorkspace(root);
  try{await regularInside(w.root,`versions/${w.current.id}/build/build.json`);}catch(error){if(error.code!=='ENOENT')throw error;unbuilt=true;}
  if(unbuilt)report=await auditSceneQuality(w.scene,await qualityInputs(w));
  else {const {dir}=await verifyLoadedBuild(w);path=join(dir,'quality-report.json');report=await json(await regularInside(dir,'quality-report.json'));}
  if(slideId&&!report.prompts.some(s=>s.slide===slideId))throw new Error('Unknown slide');
  return {report:path,sceneDigest:report.sceneDigest,qualityRevision:report.revision,...(report.artifactDigest?{artifactDigest:report.artifactDigest}:{}),findings:report.findings.filter(f=>!slideId||f.slide===slideId),...(slideId?{measurements:report.measurements.filter(m=>m.slide===slideId),critique:report.prompts.find(s=>s.slide===slideId)}:{slides:report.prompts.map(s=>({id:s.slide,criteria:s.criteria.map(c=>c.id)}))})};
}
export async function recordWorkspaceCritique({root,assessment}){root=resolve(root);return lock(root,async()=>{const {dir}=await verifiedBuild(root),quality=await json(await regularInside(dir,'quality-report.json')),receipt=assessCritique(quality,assessment),path=join(dir,'critique.json');try{await regularInside(dir,'critique.json');}catch(e){if(e.code!=='ENOENT')throw e;}await writeFile(path,JSON.stringify(receipt,null,2)+'\n',{mode:0o600});return {path,...receipt};});}

export async function applyWorkspace({root,dryRun=false},deps={}) {
  const {w,dir,record}=await verifiedBuild(root);
  if(w.manifest.format!=='google-slides')throw new Error('Apply is only for native Google Slides');
  const deck=await json(await regularInside(w.root,w.manifest.template));
  if(digest(deck)!==w.manifest.templateDigest)throw new Error('Template snapshot changed after this workspace was created, so the plan would no longer match it. Start a new workspace from the current template snapshot.');
  const plan=compileGoogleScene(w.scene,deck);
  if(JSON.stringify(await json(join(dir,'google-requests.json')))!==JSON.stringify({requests:plan.requests,writeControl:plan.writeControl}))throw new Error('Compiled plan changed');
  if(dryRun)return {presentationId:plan.presentationId,requests:plan.requests.length,limitations:plan.limitations,status:'dry run; no Google access'};
  return applyGoogleScene(w.scene,deck,await googleSession(deps));
}
export async function workspaceStatus(root) {
  return loadedWorkspaceStatus(await loadWorkspace(root));
}
export async function loadedWorkspaceStatus(w) {
  const result={root:w.root,format:w.manifest.format,version:w.current.id,sceneDigest:w.current.sceneDigest,versions:w.versions.length,coverage:coverage(w.scene,w.manifest.requiredSources),ready:false,status:'draft'};
  let checked,creativeReview;
  try{checked=await verifyLoadedBuild(w);}catch(error){
    const build=join(w.root,'versions',w.current.id,'build','build.json');
    result.next=error.code==='ENOENT'&&error.path===build?'Build this version to start native review.':error.message;
    return result;
  }
  result.build=checked.dir;
  const reviewPath=`versions/${w.current.id}/build/review/review.json`;
  try {
    const recordPath=await regularInside(w.root,reviewPath);
    const review=w.manifest.designProject?await verifyReview(join(checked.dir,'review')):await json(recordPath);
    if(w.manifest.designProject)creativeReview=review;
    if(review.source.type==='pptx'&&review.source.sha256!==checked.record.artifacts['deck.pptx'])throw new Error('Review covers a different deck');
    if(review.source.type==='google-slides'){
      result.status='native review recorded; live revision must be checked before delivery';
      result.nativeRevision=review.source.nativeRevision;
      // Offline status cannot assert that a live Google deck is still unchanged.
      result.nativeReviewRecorded=review.visualReviewComplete;
    } else result.ready=Boolean(review.visualReviewComplete)&&!review.pending.length;
    result.pending=review.pending;
    if(!creativeReview)await mapLimit(review.slides,8,async slide=>{if(hash(await readFile(await regularInside(join(checked.dir,'review'),slide.image)))!==slide.imageSha256)throw new Error('Review image changed');});
    if(result.ready)result.status='local deck reviewed; verify target editor fidelity';
  }catch(error){
    result.ready=false;
    result.next=error.code==='ENOENT'&&error.path===join(w.root,reviewPath)?'Render and review this version before sharing.':`Visual review required: ${error.message}`;
  }
  if(!w.manifest.designProject&&(w.manifest.designReport||checked.record.artifacts['quality-report.json']))try{
    const quality=await json(await regularInside(checked.dir,'quality-report.json')),saved=await json(await regularInside(checked.dir,'critique.json')),receipt=assessCritique(quality,saved.assessment);
    result.critiqueComplete=receipt.complete;result.critiqueUnresolved=receipt.unresolved;if(!receipt.complete){result.ready=false;result.status='content critique unresolved';}
  }catch(error){result.critiqueComplete=false;if(w.manifest.qualityPolicy===2||w.manifest.designReport||error.code!=='ENOENT'){result.ready=false;result.status='structured content critique required';result.critiqueNext=error.message;}}
  if(w.manifest.designProject&&creativeReview)try{
    const acceptance=await designStatus(w.designProject);
    result.userReview=acceptance.status;
    result.userAccepted=Boolean(acceptance.renderedAcceptance&&acceptance.renderedRevision===creativeReview.revision&&acceptance.renderedReview===join(checked.dir,'review'));
    result.creativeReviewComplete=result.critiqueComplete=creativeReview.creativeReviewComplete;
    if(!result.userAccepted||!result.critiqueComplete){
      result.ready=false;
      result.status=result.critiqueComplete?'awaiting rendered user review':'creative review required';
    }
  }catch(error){result.ready=false;result.userReviewNext=error.message;}
  return result;
}
