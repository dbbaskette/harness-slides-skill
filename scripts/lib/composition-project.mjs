// A composition remains the editable source. Studio edits recompile it rather
// than flattening groups and attached edges into an unrelated scene workspace.
import {readFile,writeFile,mkdir,rename,rm} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {json,digest,canonicalDigest,hash,regularInside,inside,recordedPath,recordedLocation,removeOnStop,withLock} from './common.mjs';
import {refuse} from './refusals.mjs';

import {batch,validateData,editNote,changed} from './studio-edits.mjs';

const manifestName='project.json';
export const compiledFiles=['scene.json','structure.json','compose-report.json','brand-contract.json','composition.json'];
async function atomic(path,value){const temporary=path+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});await rename(temporary,path);}finally{await rm(temporary,{force:true});}}
const locked=(root,action,waitMs)=>withLock(join(root,'.project-lock'),action,{busy:'Composition project is busy; reload before retrying',waitMs});
const compiledNote='Compiled composition';
export async function compositionBinding(dir){const hashes={};for(const name of compiledFiles)hashes[name]=hash(await readFile(await regularInside(dir,name)));return digest(hashes);}
export async function isCompositionProject(root){try{return (await json(join(root,manifestName))).tool==='harness-slides-project';}catch(e){if(e.code==='ENOENT')return false;throw e;}}
// What a compiled version says, one entry per field of each object, so two versions can be compared field by field. A
// picture counts by its content: the same file has another name after a studio edit.
async function facts(dir){
  const comp=await json(join(dir,'composition.json')),report=await json(join(dir,'compose-report.json')),found=new Map();
  const pictures=new Map((report.inputs?.assets??[]).map(a=>[a.object,a.sha256]));
  const put=(id,value)=>{for(const [key,v] of Object.entries(value))if(v!==undefined)found.set(`${id} ${key}`,canonicalDigest(v));};
  const walk=(node,id)=>{
    if(!node||typeof node!=='object')return;
    const {children,hub,...own}=node,key=node.id??id;if(node.type==='image'&&pictures.has(node.id)){delete own.asset;own.src=pictures.get(node.id);}
    put(key,{...own,...(children?{children:children.map((c,i)=>c?.id??i)}:{})});
    for(const [i,child] of (children??[]).entries())walk(child,`${key}/${i}`);walk(hub,`${key}/hub`);
  };
  const {slides,...deck}=comp;put('deck',{...deck,slides:slides.map(s=>s.id)});
  for(const {canvas,picture,...own} of slides){put(own.id,{...own,picture:picture&&{...picture,src:pictures.get(`${own.id}_picture`)??picture.src}});walk(canvas,`${own.id}/canvas`);}
  return found;
}
// The fields that edits made since the last compile changed and that this build does not have as they were left. Null when
// the newest version is itself a compile, or cannot be read and so holds nothing to keep.
async function lostEdits(project,manifest,output){
  const at=v=>resolve(project,v.compiled),current=manifest.versions.at(-1);
  if(!current||current.note===compiledNote)return null;
  try{
    const edited=await facts(at(current)),source=await facts(output),compiled=manifest.versions.findLast(v=>v.note===compiledNote);
    const base=compiled?await facts(at(compiled)).catch(()=>new Map()):new Map();
    const lost=[...new Set([...base.keys(),...edited.keys()])].filter(key=>base.get(key)!==edited.get(key)&&source.get(key)!==edited.get(key));
    return lost.length?{current,folder:at(current),lost}:null;
  }catch{return null;}
}
export async function registerComposition({output,project=output,designProject,replaceEdits=false}){
  project=resolve(project);output=resolve(output);if(output!==project)inside(project,output);
  return locked(project,async()=>{
    let manifest;try{manifest=await json(await regularInside(project,manifestName));}catch(e){if(e.code!=='ENOENT')throw e;manifest={schema:1,tool:'harness-slides-project',versions:[]};}
    if(manifest.tool!=='harness-slides-project'||manifest.schema!==1)throw new Error('Not a composition project');
    const edits=replaceEdits?null:await lostEdits(project,manifest,output);
    if(edits){
      const {current,folder,lost}=edits,source=join(folder,'composition.json');
      throw refuse(`The newest version, ${current.id} (${current.note}), was edited after the last compile, and this source does not have those edits: ${lost.slice(0,5).join(', ')}${lost.length>5?` and ${lost.length-5} more`:''}. Start from ${source}`,{code:'project-edited',
        next:`Copy ${source}${existsSync(join(folder,'assets'))?' and the assets folder beside it':''}, make your changes in the copy and compile that. To replace the edits on purpose, compile again with --replace-edits`});
    }
    const id=`v${String(manifest.versions.length+1).padStart(6,'0')}`,binding=await compositionBinding(output);
    manifest.versions.push({id,compiled:relative(project,output)||'.',binding,note:compiledNote,createdAt:new Date().toISOString(),...(designProject?{designProject:recordedPath(project,designProject,project)}:{})});
    await atomic(join(project,manifestName),manifest);return {project,id,binding};
  });
}
export async function loadCompositionProject(root){
  root=resolve(root);const manifest=await json(await regularInside(root,manifestName));
  if(manifest.schema!==1||manifest.tool!=='harness-slides-project'||!Array.isArray(manifest.versions))throw new Error('Not a composition project');
  const current=manifest.versions.at(-1);if(!current)throw new Error('The outline is ready; compile the merged composition with --project before opening the studio');
  if(current.compiled!=='.')inside(root,current.compiled);
  const compiled=resolve(root,current.compiled),binding=await compositionBinding(compiled);
  if(binding!==current.binding)throw new Error('Compiled project changed outside its version; recover from an intact version');
  const {verifyBuiltAssets}=await import('./assets.mjs');await verifyBuiltAssets(compiled);
  return {root,compiled,manifest,current:{...current,sceneDigest:binding},versions:manifest.versions,scene:await json(join(compiled,'scene.json')),composition:await json(join(compiled,'composition.json'))};
}
// Only a build made in this compiled version can be offered for download.
// Return the same bytes we checked, even if the file is replaced during the request.
class ChangedBuild extends Error {}
export async function compositionPowerPoint(w) {
  const build = w.current.build;
  if (!build || resolve(w.root, build.path) !== join(w.compiled, 'build/deck.pptx')) throw new Error('No PowerPoint build for this version.');
  const bytes = await readFile(await regularInside(w.root, relative(w.root, join(w.compiled, 'build/deck.pptx'))));
  if (hash(bytes) !== build.sha256) throw new ChangedBuild('Built artifact changed. Save a new version and rebuild.');
  return bytes;
}
export async function compositionStatus(root){
  return loadedCompositionStatus(await loadCompositionProject(root));
}
export async function loadedCompositionStatus(w){
  const {root}=w,result={root:w.root,kind:'composition',version:w.current.id,sceneDigest:w.current.sceneDigest,versions:w.versions.length,ready:false,status:'draft',next:'Build, preview and inspect this version'};
  let critiqueComplete=false;
  if (w.current.build) {
    try {
      await compositionPowerPoint(w);
      result.build = w.current.build.path;
      result.status = 'built; native review required';
      result.next = 'Preview and inspect this version';
    } catch (error) {
      result.status = error instanceof ChangedBuild ? 'built artifact changed' : 'built artifact unavailable';
      result.next = 'Save a new version and rebuild before review.';
      result.readyForUserReview = false;
      return result;
    }
  }
  if(w.current.preview)try{
    const preview=resolve(root,w.current.preview.path),{verifyCriticPacket,assessCompositionCritique}=await import('./compose-preview.mjs');
    const packet=await verifyCriticPacket(preview,await json(join(preview,'critic.json')));
    if(packet.buildBinding!==w.current.binding)throw new Error('Preview belongs to another build');
    result.preview=w.current.preview.path;result.remote=w.current.preview.remote;
    // A preview pool file that now shows a newer preview is no longer this version's remote.
    if(result.remote?.pool&&!await (await import('./preview-pool.mjs')).poolRemoteCurrent(result.remote)){result.remote=null;result.remoteReplaced='That preview has been replaced by a newer one; preview again.';}
    result.status='rendered; critique required';
    const receipt=await json(join(preview,'critique.json'));
    if(receipt.packetDigest!==digest(packet))throw new Error('Critique is stale: the preview changed after the critique was recorded. Critique the current preview again (compose critique).');
    const assessed=assessCompositionCritique(packet,{deckSha256:receipt.deckSha256,reviewer:receipt.reviewer,slides:receipt.slides,findings:receipt.findings,weakest:receipt.weakest});
    result.findings=assessed.findings;critiqueComplete=assessed.status==='clear'&&!assessed.major;result.ready=critiqueComplete;result.status=result.ready?'critiqued; show rendered output for user acceptance':'critique findings unresolved';
    result.next=result.ready?'Show the exact rendered deck and record the user decision':'Fix findings, then preview and critique the new version';
  }catch(error){result.next=error.message;}
  if(w.current.review)try{
    const {verifyReview}=await import('./slide-review.mjs'),review=await verifyReview(resolve(root,w.current.review.path));result.review=w.current.review.path;result.findings=[...(result.findings??[]),...(review.creativeQuality?.findings??[])];
    result.critiqueComplete=critiqueComplete;result.ready=review.readyForUserReview&&critiqueComplete;result.status=result.ready?'ready for user review':!critiqueComplete?'composition critique required':'native review incomplete';
    result.next=result.ready?'Show the exact rendered deck and record the user decision':!critiqueComplete?'Complete compose critique on the current full-deck preview':'Inspect and mark every slide, then complete the current design assessment';
    if(w.current.designProject){const acceptance=await (await import('./design-session.mjs')).designStatus(recordedLocation(root,w.current.designProject));result.userAccepted=Boolean(acceptance.renderedAcceptance&&acceptance.renderedRevision===review.revision&&acceptance.renderedReview===resolve(root,w.current.review.path));}
  }catch(error){result.ready=false;result.next=error.message;}
  // Readiness here is always for the user's checkpoint, never inferred acceptance.
  result.readyForUserReview=result.ready;result.ready=Boolean(result.ready&&result.userAccepted);
  if(result.ready)result.status='reviewed and accepted; deliver the reviewed artifact';
  return result;
}
// Records an artifact on the version it was made from, which need not be the newest: a version can be added while a render
// runs. Returns that version and the newest one.
export async function recordCompositionArtifact(root,compiled,kind,value){
  if(!root||!await isCompositionProject(root))return null;
  root=resolve(root);
  return locked(root,async()=>{
    const manifest=await json(await regularInside(root,manifestName)),binding=await compositionBinding(compiled),made=manifest.versions.filter(v=>v.binding===binding);
    const entry=made.findLast(v=>resolve(root,v.compiled)===resolve(compiled))??made.at(-1);
    if(!entry)throw new Error(`no version of ${root} holds this build`);
    entry[kind]={...value,path:recordedPath(root,value.path,root)};await atomic(join(root,manifestName),manifest);
    return {version:entry.id,newest:manifest.versions.at(-1).id};
  },30_000);
}
// For a preview or review that is already made: the work is good whether or not the project could note it, so a failure
// to record is a warning in the result.
export async function noteCompositionArtifact(...args){
  try{
    const noted=await recordCompositionArtifact(...args);
    return noted&&noted.version!==noted.newest?`Recorded on ${noted.version}, which it was made from; the project's newest version is ${noted.newest}`:undefined;
  }catch(error){return `This ${args[2]} is complete, but the project could not record it: ${error.message}. Run the command again to record it`;}
}
// The preview recorded for the version made from this build, if any.
export async function recordedPreview(root,compiled){
  if(!root||!await isCompositionProject(root))return null;
  const manifest=await json(await regularInside(resolve(root),manifestName)),binding=await compositionBinding(compiled);
  const path=manifest.versions.findLast(v=>v.binding===binding&&v.preview)?.preview.path;
  return path?resolve(root,path):null;
}
// Use one inventory for both the editor and its write boundary.
function editSources(comp) {
  const sources = new Map();
  function walk(node) {
    if (!node) return;
    if (node.type === 'chart' || node.type === 'table') sources.set(node.id, {node,key:'data'});
    if (node.id && typeof node.text === 'string') sources.set(node.id, {node, key:'text'});
    for (const child of node.children ?? []) walk(child);
    walk(node.hub);
  }
  for (const slide of comp.slides) {
    sources.set(slide.id + '_title', {node:slide, key:'title'});
    walk(slide.canvas);
  }
  return sources;
}
// The caption under each chart as authored; blank when the chart has none.
export function chartCaptions(comp) { return new Map([...editSources(comp)].filter(([,{node}])=>node.type==='chart').map(([id,{node}])=>[id,node.source ?? ''])); }
export function editableCompositionObjects(comp) { return [...editSources(comp).keys()]; }
async function revise(w,composition,base,expectedDigest,note){
  if(w.current.sceneDigest!==expectedDigest)throw changed('Composition changed since it was opened: someone saved a newer version first. Reload to see it, then make your edit again.');
  const {compileCompositionFile}=await import('./compose-file.mjs');
  // Input images already live in the immutable compiled folder. Resolve only
  // these copied inputs; the original authoring source need not still exist.
  const walk=n=>{if(!n)return;if(n.type==='image'&&n.src&&!/^https:/.test(n.src))n.src=resolve(base,n.src);for(const c of n.children??[])walk(c);walk(n.hub);};
  for(const s of composition.slides){walk(s.canvas);if(s.picture?.src)s.picture.src=resolve(base,s.picture.src);}
  const sources=join(w.root,'.project-inputs');await mkdir(sources,{recursive:true,mode:0o700});const temporary=join(sources,randomUUID()+'.json');
  await writeFile(temporary,JSON.stringify(composition),{flag:'wx',mode:0o600});
  const output=join(w.root,'versions',`v${String(w.versions.length+1).padStart(6,'0')}`);await mkdir(join(w.root,'versions'),{recursive:true});
  let created=false;
  try{
    // Caller owns the project lock; register only after compilation succeeds.
    const report=await json(join(base,'compose-report.json'));let fonts;
    if(report.fonts){fonts=temporary+'.fonts.json';await writeFile(fonts,JSON.stringify(report.fonts),{flag:'wx',mode:0o600});}
    try{await compileCompositionFile({file:temporary,brand:join(base,'brand-contract.json'),fonts,project:w.root,output,'design-project':w.current.designProject?recordedLocation(w.root,w.current.designProject):undefined,register:false});created=true;}finally{if(fonts)await rm(fonts,{force:true});}
    w.manifest.versions.push({id:`v${String(w.versions.length+1).padStart(6,'0')}`,compiled:relative(w.root,output),binding:await compositionBinding(output),note,createdAt:new Date().toISOString(),designProject:w.current.designProject});
    await atomic(join(w.root,manifestName),w.manifest);return w.manifest.versions.at(-1);
  }catch(error){if(created)await rm(output,{recursive:true,force:true});throw error;}finally{await rm(temporary,{force:true});}
}
export async function editCompositionProject(request){
  const {root,expectedDigest} = request, edits = batch(request);
  return locked(root, async () => {
    const w = await loadCompositionProject(root), sources = editSources(w.composition);
    if (expectedDigest !== w.current.sceneDigest) throw changed('Composition changed since it was opened. Reload before saving.');
    const elements = new Map(w.scene.slides.flatMap(s=>s.elements.map(e=>[e.id,e])));
    let changed = false;
    for (const {id,fields} of edits) {
      const notes = Object.hasOwn(fields,'notes');
      const {node,key} = notes ? {node:w.composition.slides.find(s=>s.id===id),key:'notes'} : sources.get(id) ?? {};
      if (!node || Object.keys(fields).length !== 1) throw new Error('Edit one source field per object. Use the composition source for layout changes.');
      if (key === 'data') {
        const e = elements.get(id), own = fields.data?.source?.trim?.();
        // A blank source means no caption: the scene then records the slide's own sources, which are never drawn.
        const data = e?.type === 'chart' && own === '' ? {...fields.data,source:e.source} : fields.data;
        validateData(e,data);
        if (node.type === 'table') node.rows = data.rows;
        else {
          node.data = {categories:data.categories,series:data.series.map(({name,values})=>({name,values}))};
          if (own === '') delete node.source;
          else if (data.source !== e.source) node.source = data.source;
          for (const key of ['title','units']) {
            if (data[key]?.trim()) node[key] = data[key];
            else delete node[key];
          }
        }
      } else {
        const value = notes ? fields.notes : fields.text;
        if (typeof value !== 'string') throw new Error('Edit text or speaker notes.');
        if ((node[key] ?? '') === value) continue;
        node[key] = value;
      }
      changed = true;
    }
    if (!changed) return {unchanged:true,...w.current};
    return revise(w,w.composition,w.compiled,expectedDigest,editNote(w.scene,edits));
  });
}
export async function restoreCompositionProject({root,id,expectedDigest}){
  return locked(root,async()=>{const w=await loadCompositionProject(root),version=w.versions.find(v=>v.id===id);if(!version)throw new Error('Unknown version');
    const base=resolve(root,version.compiled);if(await compositionBinding(base)!==version.binding)throw new Error('Saved version changed');
    return revise(w,await json(join(base,'composition.json')),base,expectedDigest,`Restored ${id}`);
  });
}
export async function buildCompositionProject(root,expectedDigest){
  const w=await loadCompositionProject(root);
  if(expectedDigest!==undefined&&w.current.sceneDigest!==expectedDigest)throw changed('The draft has changed. Reload before building.');
  const build=join(w.compiled,'build');await mkdir(build,{recursive:true});const output=join(build,'deck.pptx');
  if(w.current.designProject){const report=await json(join(w.compiled,'compose-report.json'));await (await import('./design-session.mjs')).requireSceneDesign(w.scene,recordedLocation(root,w.current.designProject),report.designRevision);}
  let old;try{old=await readFile(output);}catch(e){if(e.code!=='ENOENT')throw e;}
  // A deck that no version records was left by a build that was stopped; it is built again.
  if(old&&w.current.build){if(hash(old)!==w.current.build.sha256)throw new Error('Existing build changed; save a new version');return {build:output,status:'unchanged build'};}
  const drawn=join(build,`.deck-${randomUUID()}.pptx`),kept=removeOnStop(drawn);
  try{
    const {renderCompositionDir}=await import('./compose-file.mjs'),result=await renderCompositionDir({file:w.compiled,output:drawn});
    await rename(drawn,output);await recordCompositionArtifact(root,w.compiled,'build',{path:output,sha256:result.sha256});return {build:output,...result,output};
  }finally{await rm(drawn,{force:true});kept();}
}
