#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { writeFile, mkdir, rm, realpath } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { json, saveJson, sandboxHint } from './lib/common.mjs';
import { contract, coverage, sceneFindings } from './lib/scene.mjs';
import { pptxTool } from './lib/presentation-tools.mjs';
import { snapshotDeck, copyGoogleDeck, googleSession, compileGoogleScene, compileGoogleNotes, verifyGoogleSceneReadback, verifyGooglePreservation } from './lib/google-slides.mjs';
import { request, checkDriveAccess, probeGooglePresentation, exportDeck, importDeck } from './google-drive-deck.mjs';
import { runtimeVersion, capabilities } from './lib/runtime-version.mjs';
import {proposeDesign,respondDesign,designStatus,getApprovedDesign,presentDesign,requireSceneDesign,designRevisionOf} from './lib/design-session.mjs';
import {refuse,refusal,imageProblem} from './lib/refusals.mjs';
const usage=`  --version | version
  design propose --project DIR --file proposal.json [--expected REVISION] [--mode guided|batch] [--brand brand-contract.json]
  design status|check --project DIR
  design respond --project DIR --file actual-user-reply.json
  design present --project DIR --output REVIEW_DIR --revision HASH [--accept-findings]
    (--accept-findings: put a review with unresolved findings to the person, the findings listed; only their answer approves it)
    (design takes --json: a refusal is printed as JSON on stdout, exit 1)
  usage stage --project DIR --task ID --stage analysis|design|assets|build|review|corrections|delivery
  usage record --project DIR --task ID --stage STAGE --file events.json
  usage report --project DIR --task ID [--slides N]
  delivery inspect --file scene.json [--format pdf|pptx|google-slides] [--companion PATH ...]
  outline contract [--brand brand-contract.json] | check --file outline.json [--brand brand-contract.json]
  outline draft --file outline.json [--brand brand-contract.json] --output draft.html
  outline start --file outline.json [--brand brand-contract.json] --output NEW_DIR
  compose contract [--brand brand-contract.json] | compile --file composition.json [--brand brand-contract.json] [--fonts fonts.json] [--design-project DIR [--section]] [--asset-project DIR] [--project ROOT [--replace-edits]] [--outline outline.json] [--output NEW_DIR]   (no --output: check only)
    (--project refuses a source that lacks edits or a restore made since the last compile; --replace-edits compiles it anyway)
  compose layouts [--brand brand-contract.json]
  compose merge --file parts.json --output NEW_composition.json
  compose critique --file PREVIEW_DIR --assessment critique.json
  compose sheet --image A.png --image B.png [--image C.png ...] --output NEW_sheet.png
  compose render --file COMPILED_DIR --output new.pptx
  compose preview --file COMPILED_DIR --output NEW_DIR [--slide ID] [--file-id RECEIPT] [--renderer google|local] [--pool-size N | --new-preview-file] [--refresh] [--fonts fonts.json] [--design-project DIR [--section]]
    (google reuses the preview pool, "Harness Slides preview 1".."N" in Drive, default 4; --new-preview-file makes a new Drive file instead; --refresh draws again instead of reusing a cached render)
    (--section: the composition is a contiguous run of approved slides, not the whole deck)
    (compose compile|preview take --json: a refusal is printed as JSON on stdout, exit 1)
  deck contract [--id COMPONENT] | inspect --file plan.json | compile --file plan.json [--brand brand-contract.json] [--fonts fonts.json] [--design-project DIR] --output NEW_DIR
  scene contract | validate --file scene.json [--required evidence.json]
  workspace init --project NEW_DIR --file scene.json [--format google-slides|pptx] [--template snapshot.json] [--source deck.pptx] [--required evidence.json] [--design-report design-report.json] [--fonts fonts.json] [--design-project DIR]
  workspace status|history|build --project DIR
  workspace save --project DIR --file scene.json --expected DIGEST [--note TEXT]
  workspace restore --project DIR --version v000001 --expected DIGEST
  workspace repair --project DIR --slide ID
  workspace quality --project DIR [--slide ID] | critique --project DIR --assessment review.json
  studio --project DIR [--port N] (scene workspace or compiled composition project)
  pptx inspect --file deck.pptx [--slide N] [--object ID] [--json]
  pptx patch --file original.pptx --plan patch.json --output new.pptx
  pptx compare --file original.pptx --after new.pptx [--allow changes.json]
  pptx align --file deck.pptx [--slide N] [--output new.pptx]   (no --output: audit only; near-aligned peers, sizes and gaps)
  pptx changes --file before.pptx --after after.pptx [--output NEW_summary.md]   (slide-by-slide summary of what changed)
  pptx render --file scene.json --output new.pptx [--brand brand-contract.json]
  pptx compose --plan composition.json --output new.pptx
  template inspect --file template.pptx --output contract.json
  template choose --file manifest.json [--id ID] [--query WORDS] [--format google-slides|pptx]
  layouts [--query WORDS] [--id ID] [--limit N]
  drive check | export --file-id ID --output deck.pptx | import --file deck.pptx [--name TITLE] [--folder-id ID] | pool   (pool: the preview pool's folder and files on this computer)
  review --file deck.pptx | --previews native-previews.json --output DIR
  review --previews native-previews.json --output DIR --design-project DIR --native-snapshot snapshot.json --decisions mapping.json
  review --file deck.pptx --output DIR --design-project DIR --quality-report built-quality.json
  review --compiled COMPILED_DIR --output DIR --design-project DIR   (renders DIR/deck.pptx from the build and reviews it against the design)
    (--file and --compiled take [--renderer local|google] [--file-id RECEIPT] [--pool-size N | --new-preview-file]: local is LibreOffice, google renders through the Drive preview pool)
  review --output DIR --slide ID | --packets   (--packets: every slide's packet in one call)
  review --output DIR --assessment critique.json --revision HASH
  review --file deck.pptx --output DIR --review-context context.json   (opt-in verified draft inspection reuse; final readiness still needs consistency)
  review --output DIR --finalize --revision HASH --note TEXT   (inspect the exact whole deck after pending slides)
  review --output DIR --mark 1-6,9 --revision HASH --note TEXT [--status reviewed|unresolved]
    (review takes --json: a refusal is printed as JSON on stdout, exit 1)
  icons copy --plan icon-copy.json
  images status|check [--provider gemini-api|gemini-web]   (default gemini-api: paid, needs GEMINI_API_KEY)
  images generate --project DIR [--task ID] --id ID --prompt-file brief.txt --output assets/image.png [--alt TEXT] [--style art-style.txt] [--aspect 16:9] [--size 1K|2K|4K] [--reference image.png] [--model NAME] [--api interactions|generate-content] [--provider NAME]
  images download --project DIR --id ID [--alt TEXT] [--provider NAME]
    (a downloaded image is recorded in the project's asset manifest under its ID)
    (images takes --json: a refusal is printed as JSON on stdout, exit 1)
  assets add-supplied FILE --project DIR --alt TEXT --source TEXT [--restrictions TEXT] [--id ID] [--kind supplied|screenshot|chart]
  assets icon ICON_ID --project DIR [--id ID] [--alt TEXT] [--brand brand-contract.json]
  assets status|check --project DIR [--design-project DIR] [--brand brand-contract.json (check)]
    (assets takes --json: a refusal is printed as JSON on stdout, exit 1)
  setup images [--provider gemini-web]
  doctor [--format pptx|google-slides]
  install [--dry-run] [--home DIR] [--shared DIR]`;
const legacyUsage=`  google snapshot --file-id ID --output snapshot.json
  google copy --file-id ID --name TITLE
  google compile | notes --file scene.json --template snapshot.json --output plan.json [--local-images]
  google verify --file scene.json --template after.json [--source before.json]
  google previews --file-id ID --output NEW_DIR
  workspace apply --project DIR [--dry-run]
  doctor --google-check [--file-id ID]`;
// The index lists each command once; --help COMMAND prints that command's full usage lines.
const summary=[['version','runtime address, version and capabilities (--version: the version only)'],['design','propose|status|check|respond|present: the per-slide design checkpoint'],['usage','stage|record|report: task token counts and coverage'],['delivery','inspect: what each delivery format shows'],['outline','contract|check|draft|start: the draft outline'],['compose','contract|compile|layouts|merge|critique|sheet|render|preview: compositions'],['deck','contract|inspect|compile: typed component plans'],['scene','contract|validate'],['workspace','init|status|history|build|save|restore|repair|quality|critique'],['studio','local editing studio for a project'],['pptx','inspect|patch|compare|align|changes|render|compose'],['template','inspect|choose'],['layouts','search layout recipes'],['drive','check|export|import|pool: Google Drive'],['review','prepare, inspect, mark, assess and finalize a native review'],['icons','copy'],['images','status|check|generate|download'],['assets','add-supplied|icon|status|check'],['setup','images'],['doctor','check prerequisites'],['install','install this runtime']];
export const help=`Harness Slides · brand-neutral editable decks
Usage: node scripts/harness-slides.mjs COMMAND ACTION [options]
Full usage of a command: --help COMMAND (legacy helpers: --help legacy)

${summary.map(([c,s])=>`  ${c.padEnd(10)}${s}`).join('\n')}

AI owns the scene. HTML previews are drafts; native renders and visual inspection are required.`;
// One command's lines from the full usage: its own lines and the notes indented beneath them.
export function commandHelp(name) {
  if(['legacy','google'].includes(name))return 'Legacy (not used by the guidance):\n'+legacyUsage;
  const out=[];let keep=false;
  for(const line of usage.split('\n')){if(!line.startsWith('    '))keep=line.slice(2).split(/[ |]/)[0]===name||name==='version'&&line.startsWith('  --version');if(keep)out.push(line);}
  return out.length?out.join('\n'):null;
}
export async function nativePreviews({fileId,output},deps={}) {
  if(!output)throw new Error('Choose a new preview output directory');
  const auth=await googleSession(deps),deck=await snapshotDeck(fileId,auth);
  output=resolve(output);await mkdir(output);
  try {
    const slides=[];
    for(const [i,s] of deck.slides.entries()) {
      const thumb=await(await request(`https://slides.googleapis.com/v1/presentations/${fileId}/pages/${s.objectId}/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE`,{},auth)).json();
      const url=new URL(thumb.contentUrl);
      if(url.protocol!=='https:'||!(url.hostname.endsWith('.googleusercontent.com')||url.hostname==='googleusercontent.com'))throw new Error('Unexpected native preview host');
      // Signed thumbnail URLs do not receive an OAuth bearer token.
      const response=await (deps.imageFetcher??fetch)(url,{signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw new Error('Native preview download failed');
      const data=Buffer.from(await response.arrayBuffer());
      if(data.length>20*1024*1024||!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Native preview must be a bounded PNG');
      const image=`slide-${i+1}.png`;await writeFile(join(output,image),data,{flag:'wx',mode:0o600});
      slides.push({id:s.objectId,title:`Slide ${i+1}`,hidden:false,image});
    }
    if((await snapshotDeck(fileId,auth)).revisionId!==deck.revisionId)throw new Error('Deck changed while rendering; prepare fresh native previews');
    const manifest={presentationId:fileId,revision:deck.revisionId,renderer:'Google Slides native thumbnail API',expectedSlideCount:slides.length,slides};
    await saveJson(join(output,'native-previews.json'),manifest);return {output,slides:slides.length,revision:deck.revisionId};
  }catch(error){await rm(output,{recursive:true,force:true});throw error;}
}
export async function main(argv=process.argv.slice(2)) {
  if(argv.length===1&&argv[0]==='--version'){console.log(`Harness Slides ${(await runtimeVersion()).runtimeVersion}`);return;}
  const {values:v,positionals:p}=parseArgs({args:argv,allowPositionals:true,options:Object.fromEntries([
    'task','stage','slides','review-context','brand','file','after','allow','plan','output','project','format','template','source','required','expected','note','version','slide','object','previews','mark','revision','status','port','file-id','folder-id','name','home','shared','query','id','limit','soffice','pdftoppm','pdfinfo','prompt-file','model','fonts','design-report','assessment','design-project','native-snapshot','decisions','quality-report'
  ,'compiled','renderer','provider','style','aspect','size','api','mode','alt','restrictions','kind','asset-project','outline','pool-size'].map(k=>[k,{type:'string'}]).concat([['reference',{type:'string',multiple:true}],['companion',{type:'string',multiple:true}],['image',{type:'string',multiple:true}]],['finalize','help','json','dry-run','refresh','google-check','local-images','section','packets','accept-findings','new-preview-file','replace-edits'].map(k=>[k,{type:'boolean'}])))});
  const [command,action]=p;
  if(!(v.json&&(['design','assets','images','review'].includes(command)||command==='compose'&&['compile','preview'].includes(action))))return run(v,p);
  // A caller that asked for JSON reads a refusal from stdout instead of parsing stderr.
  try{return await run(v,p);}catch(error){
    const revision=command==='design'?v.project?await designRevisionOf(v.project):null:v['design-project']?await designRevisionOf(v['design-project']):action==='preview'&&v.file?await json(join(resolve(v.file),'compose-report.json')).then(r=>r.designRevision??null,()=>null):command==='review'&&v.output?await json(join(resolve(v.output),'review.json')).then(r=>r.designRevision??null,()=>null):null;
    console.log(JSON.stringify(refusal(error,revision)));process.exitCode=1;
  }
}
// "1-6,9": slide numbers and ranges of them.
export function slideNumbers(text) {
  return text.split(',').flatMap(part=>{
    const [,first,last=first]=part.trim().match(/^(\d{1,3})(?:-(\d{1,3}))?$/)??[],count=last-first+1;
    if(!(count>0))throw refuse(`--mark takes slide numbers and ranges, such as 1-6,9 (got "${part.trim()}")`,{code:'input-invalid'});
    return Array.from({length:count},(_,i)=>Number(first)+i);
  });
}
const seeHelp='See: node scripts/harness-slides.mjs --help';
// Flags each action reads unconditionally; without one the action cannot run.
const required={usage:{stage:['project','task','stage'],record:['project','task','stage','file'],report:['project','task']},workspace:{init:['project','file'],save:['project','file','expected'],restore:['project','version','expected'],build:['project'],history:['project'],status:['project'],repair:['project','slide'],quality:['project'],critique:['project','assessment'],apply:['project']},design:{propose:['project','file'],status:['project'],check:['project'],respond:['project','file'],present:['project']},studio:['project'],pptx:{inspect:['file'],patch:['file','plan','output'],compare:['file','after'],align:['file'],changes:['file','after'],render:['file','output'],compose:['plan','output']},template:{inspect:['file','output'],choose:['file']},scene:{validate:['file']},deck:{inspect:['file'],compile:['file']},delivery:{inspect:['file']},icons:{copy:['plan']},google:{compile:['file','template','output'],notes:['file','template','output'],verify:['file','template']}};
const placeholder={project:'DIR',expected:'DIGEST',version:'v000001',slide:'ID',output:'PATH'};
const commandFlags={
  version:[],
  design:{propose:['project','file','expected','mode','brand','json'],
    status:['project','json'],
    check:['project','json'],
    respond:['project','file','json'],
    present:['project','output','revision','accept-findings','json']},
  usage:{stage:['project','task','stage'],record:['project','task','stage','file'],report:['project','task','slides']},
  delivery:{inspect:['file','format','companion']},
  outline:{contract:['brand','fonts'],
    check:['file','brand','fonts'],
    draft:['file','brand','output','fonts'],
    start:['file','brand','output','fonts']},
  compose:{contract:['brand','fonts'],
    compile:['file','brand','output','fonts','design-project','asset-project','section','json','project','outline','replace-edits'],
    layouts:['brand'],
    merge:['file','output'],
    critique:['file','assessment'],
    sheet:['image','output'],
    render:['file','output'],
    preview:['file','output','slide','file-id','renderer','new-preview-file','pool-size','refresh','fonts','design-project','section','json','project']},
  deck:{contract:['id'],
    inspect:['file'],
    compile:['file','brand','output','fonts','design-project']},
  setup:{images:['provider']},
  images:{status:['provider','json'],
    check:['provider','json'],
    generate:['project','task','id','prompt-file','output','reference','model','design-project','slide','provider','style','aspect','size','api','alt','json'],
    download:['project','id','provider','alt','json']},
  assets:{'add-supplied':['project','alt','source','restrictions','id','kind','json'],
    icon:['project','id','alt','brand','json'],
    status:['project','design-project','json'],
    check:['project','design-project','brand','json']},
  scene:{contract:[],
    validate:['file','required']},
  workspace:{init:['project','file','format','template','source','required','brand','design-report','fonts','design-project'],
    save:['project','file','expected','note'],
    restore:['project','version','expected'],
    build:['project'],
    history:['project'],
    status:['project'],
    repair:['project','slide'],
    quality:['project','slide'],
    critique:['project','assessment'],
    apply:['project','dry-run']},
  pptx:{inspect:['file','slide','object','json'],
    patch:['file','plan','output'],
    compare:['review-context','brand','file','after','allow'],
    align:['file','slide','output'],
    changes:['file','after','output'],
    render:['file','output','brand','design-project'],
    compose:['plan','output']},
  template:{inspect:['file','output'],
    choose:['file','id','query','format']},
  google:{compile:['file','template','output','local-images','design-project'],
    notes:['file','template','output'],
    verify:['file','template','source'],
    snapshot:['file-id','output'],
    copy:['file-id','name'],
    previews:['file-id','output']},
  drive:{check:[],
    export:['file-id','output'],
    import:['file','name','folder-id'],
    pool:[]},
  icons:{copy:['plan']},
  studio:['project','port'],
  review:['review-context','finalize','file','previews','compiled','output','refresh','mark','revision','note','status','soffice','pdftoppm','pdfinfo','assessment','design-project','native-snapshot','decisions','quality-report','slide','packets','renderer','file-id','new-preview-file','pool-size','json'],
  doctor:['google-check','file-id','format'],
  install:['dry-run','home','shared'],
  layouts:['query','id','limit']
};
const commands=Object.keys(commandFlags);
async function run(v,p) {
  const [command,action,...extra]=p;
  if(!command||v.help||command==='help'){
    // --help COMMAND (or help COMMAND) prints that command's full usage; a bare --help prints the index.
    const name=command==='help'?action:command;if(!name){console.log(help);return;}
    const text=commandHelp(name);if(!text)throw new Error(`Unknown command "${name}". Commands: ${commands.join(', ')}. ${seeHelp}`);console.log(text);return;}
  // Two asset actions name their subject: the supplied file, or the brand icon ID.
  const subject=command==='assets'&&['add-supplied','icon'].includes(action)?extra.shift():undefined;
  if(extra.length)throw new Error(`Too many arguments: ${extra.map(x=>`"${x}"`).join(', ')} after ${[command,action,subject].filter(Boolean).join(' ')}. ${seeHelp}`);
  if(Array.isArray(commandFlags[command])&&action)throw new Error('This command has no action argument');
  const allowed=Object.hasOwn(commandFlags,command)?commandFlags[command]:undefined;
  const flags=Array.isArray(allowed)?allowed:allowed&&Object.hasOwn(allowed,action)?allowed[action]:undefined;
  if(!flags)throw new Error(allowed?`${action?`${command} has no action "${action}"`:`${command} needs an action`}. Its actions: ${Object.keys(allowed).join(', ')}. ${seeHelp}`:`Unknown command "${command}". Commands: ${commands.join(', ')}. ${seeHelp}`);
  for(const key of Object.keys(v))if(!flags.includes(key))throw new Error(`--${key} is not valid for this command`);
  // A flag the command reads unconditionally is asked for by name, before a missing path surfaces as a Node error.
  const missing=(Array.isArray(allowed)?required[command]:required[command]?.[action])?.filter(k=>v[k]===undefined)??[];
  if(missing.length)throw refuse(`${[command,action].filter(Boolean).join(' ')} needs ${missing.map(k=>`--${k} ${placeholder[k]??'FILE'}`).join(' and ')}. ${seeHelp}`,{code:'input-invalid'});
  // Preparing a review and each operation on it are separate calls.
  if(command==='review'){const operations=['finalize','mark','assessment','slide','packets'].filter(k=>v[k]);if(operations.length&&(operations.length>1||['review-context','file','previews','compiled','refresh','design-project','native-snapshot','decisions','quality-report','renderer','file-id','new-preview-file','pool-size'].some(k=>v[k])))throw refuse('Prepare and mark are separate operations',{code:'input-invalid',next:'Prepare in one call (review --compiled, --file or --previews with their inputs), then run --slide, --packets, --mark or --assessment in separate calls, each with --output and its own options only'});}
  let result;
  if(command==='scene'&&action==='contract'){console.log(contract);return;}
  if(command==='outline'&&action==='contract'){const m=await import('./lib/outline.mjs');console.log(m.outlineContract+(v.brand?'\n'+await m.outlineSizes(await json(v.brand),{fonts:v.fonts?await json(v.fonts):undefined}):''));return;}
  if(command==='compose'&&action==='contract'){const m=await import('./lib/compose.mjs');console.log(m.composeContract+(v.brand?'\n'+await m.composeSizes(await json(v.brand),{fonts:v.fonts?await json(v.fonts):undefined}):''));return;}
  if(command==='version')result={...await runtimeVersion(),capabilities:[...capabilities]};
  else if(command==='design'){result=action==='propose'?await proposeDesign({project:v.project,plan:await json(v.file),expected:v.expected,mode:v.mode,brand:v.brand}):action==='respond'?await respondDesign({project:v.project,reply:await json(v.file)}):action==='check'?{...await getApprovedDesign(v.project),buildAllowed:true}:action==='present'?await presentDesign({project:v.project,review:v.output,revision:v.revision,acceptFindings:v['accept-findings']}):await designStatus(v.project);}
  else if(command==='usage')result=await (await import('./lib/usage.mjs')).usage(action,v);
  else if(command==='delivery'){const {inspectDelivery}=await import('./lib/delivery.mjs');result=await inspectDelivery({scene:await json(v.file),format:v.format,companions:v.companion??[]});}
  else if(command==='outline'){const m=await import('./lib/outline.mjs');result=action==='check'?await m.checkOutlineFile(v):action==='draft'?await m.draftOutlineFile(v):await m.startOutlineFile(v);}
  else if(command==='compose'){const m=await import('./lib/compose-file.mjs');result=action==='layouts'?await (await import('./lib/pptx-native.mjs')).templateLayouts(v.brand?await json(v.brand):await (await import('./lib/brand-contract.mjs')).neutralBrandContract()):action==='merge'?await m.mergeCompositionFiles(v):action==='render'?await m.renderCompositionDir(v):action==='critique'?await (await import('./lib/compose-preview.mjs')).recordCritique(v):action==='sheet'?await (await import('./lib/contact-sheet.mjs')).sheetFiles(v):action==='preview'?await import('./lib/compose-preview.mjs').then(async p=>p.previewSummary(await p.previewComposition(v))):await m.compileCompositionFile(v);}
  else if(command==='deck'){const {componentContract,inspectDeckPlan,compileDeckFile}=await import('./lib/deck-plan.mjs');result=action==='contract'?componentContract(v.id):action==='inspect'?inspectDeckPlan(await json(v.file)):await compileDeckFile(v);}
  else if(command==='setup'||command==='images') { if(action==='generate'&&v['design-project']){const approved=await getApprovedDesign(v['design-project']);if(!v.slide||!approved.plan.slides.some(s=>s.id===v.slide&&s.intent.visual.family==='generated-art'))throw new Error('Generate only the selected approved slide artwork');}const { images }=await import('./lib/images.mjs');try{result=await images(command==='setup'?'setup':action,{project:v.project,task:v.task,id:v.id,promptFile:v['prompt-file'],output:v.output,references:v.reference,model:v.model,provider:v.provider,style:v.style,aspect:v.aspect,size:v.size,api:v.api,alt:v.alt,slide:v.slide});}catch(error){if(error.name==='ImagesError'&&!error.problem)error.problem=imageProblem(error,{provider:v.provider??'gemini-api',asset:v.id??null,slide:v.slide??null});throw error;} }
  else if(command==='assets'){const m=await import('./lib/assets.mjs');result=action==='add-supplied'?await m.addSupplied({...v,file:subject}):action==='icon'?await m.recordIcon({...v,icon:subject}):action==='status'?await m.assetStatus(v):await m.checkAssets(v);}
  else if(command==='scene'&&action==='validate'){const s=await json(v.file);result={coverage:coverage(s,v.required?await json(v.required):[]),findings:sceneFindings(s)};}
  else if(command==='workspace') {
    const { initWorkspace, loadWorkspace, saveScene, restoreVersion, history, buildWorkspace, applyWorkspace, workspaceQuality, recordWorkspaceCritique, workspaceStatus } = await import('./lib/workspace.mjs');
    const m=await import('./lib/composition-project.mjs');
    if(['status','history','build','restore'].includes(action)&&await m.isCompositionProject(v.project)){result=action==='status'?await m.compositionStatus(v.project):action==='history'?(await m.loadCompositionProject(v.project)).versions:action==='build'?await m.buildCompositionProject(v.project):await m.restoreCompositionProject({root:v.project,id:v.version,expectedDigest:v.expected});}
    else if(action==='init')result=await initWorkspace({root:v.project,scene:await json(v.file),format:v.format,template:v.template,source:v.source,requiredSources:v.required?await json(v.required):[],brandContract:v.brand?await json(v.brand):undefined,designReport:v['design-report']?await json(v['design-report']):undefined,fonts:v.fonts?await json(v.fonts):undefined,designProject:v['design-project'],base:dirname(resolve(v.file))});
    else if(action==='save')result=await saveScene({root:v.project,scene:await json(v.file),expectedDigest:v.expected,note:v.note});
    else if(action==='restore')result=await restoreVersion({root:v.project,id:v.version,expectedDigest:v.expected});
    else if(action==='build')result=await buildWorkspace({root:v.project});
    else if(action==='history')result=await history(resolve(v.project));
    else if(action==='status')result=await workspaceStatus(v.project);
    else if(action==='apply')result=await applyWorkspace({root:v.project,dryRun:v['dry-run']});
    else if(action==='quality')result=await workspaceQuality(v.project,v.slide);
    else if(action==='critique')result=await recordWorkspaceCritique({root:v.project,assessment:await json(v.assessment)});
    else if(action==='repair'){const w=await loadWorkspace(v.project),slide=w.scene.slides.find(s=>s.id===v.slide);if(!slide)throw new Error('Unknown slide');result={version:w.current.id,expectedDigest:w.current.sceneDigest,slide,quality:await workspaceQuality(v.project,slide.id),next:'Patch only selected objects; save with expected digest, rebuild and render'};}
    else throw new Error('Unknown workspace action');
  } else if(command==='studio') {
    const { startStudio } = await import('./lib/studio.mjs');
    const studio=await startStudio({root:v.project,port:v.port?Number(v.port):0}).catch(error=>{
      if(error.syscall!=='listen')throw error;
      throw refuse(error.code==='EADDRINUSE'?`The studio could not start: port ${v.port} is in use. Choose another --port, or leave it out`:`The studio could not open a local port (${error.message}). ${sandboxHint('opening a local port')}`,{code:'unclassified'});
    });console.log(`Harness Slides Studio: ${studio.url}\nPress Ctrl-C to stop.`);for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>studio.close().then(()=>process.exit()));return;
  } else if(command==='pptx') {
    const { renderPptxScene, composePptx } = await import('./lib/pptx-render.mjs');
    if(action==='inspect'){const deck=await pptxTool('inspect',[v.file]);
      // --slide and --object narrow both forms; --json keeps every field, the short form what a patch needs.
      const slides=deck.slides.filter(s=>!v.slide||s.number===Number(v.slide)).map(s=>v.object?{...s,objects:s.objects.filter(o=>o.id===v.object)}:s);
      if(v.slide&&!slides.length)throw new Error(`No slide ${v.slide}; the deck has ${deck.slides.length}`);
      if(v.object&&!slides.some(s=>s.objects.length))throw new Error(`No object ${v.object}${v.slide?` on slide ${v.slide}`:''}; inspect without --object to list them`);
      // An object with several text runs is patched run by run, each named by its place in this list, from 0.
      const runs=o=>o.runs.length>1?{runs:o.runs}:{};
      result=v.json?{...deck,slides}:{sha256:deck.sha256,size:deck.size,slides:slides.map(s=>({number:s.number,id:s.id,title:s.title,objects:s.objects.map(({id,name,type,text,box,contentHash,...o})=>({id,name,type,text,box,contentHash,...runs(o)}))}))};}
    else if(action==='patch')result=await pptxTool('patch',[v.file,v.plan,v.output]);
    else if(action==='compare')result=await pptxTool('compare',[v.file,v.after,...(v.allow?[v.allow]:[])]);
    else if(action==='align')result=await pptxTool('align',[v.file,JSON.stringify({output:v.output,slide:v.slide})]);
    else if(action==='changes')result=await pptxTool('changes',[v.file,v.after,...(v.output?[v.output]:[])]);
    else if(action==='render'){const scene=await json(v.file);await requireSceneDesign(scene,v['design-project']);result=await renderPptxScene(scene,v.output,{base:resolve(v.file,'..'),brand:v.brand?await json(v.brand):undefined});}
    else if(action==='compose')result=await composePptx({...await json(v.plan),output:v.output});
    else throw new Error('Unknown PPTX action');
  } else if(command==='template') {
    const { chooseTemplate } = await import('./lib/template-routing.mjs');
    if(action==='inspect'){const d=await pptxTool('inspect',[v.file]);const c={version:1,sourceSha256:d.sha256,canvas:d.size,observedTokens:d.observedTokens,layouts:d.layouts,slides:d.slides.map(({id,number,title,objects,layoutPart})=>({id,number,title,objects,layoutPart})),authority:'Observed native source; a brand add-on supplies usage policy'};await saveJson(v.output,c);result={output:v.output,layouts:c.layouts.length,slides:c.slides.length};}
    else if(action==='choose')result=chooseTemplate(await json(v.file),{id:v.id,query:v.query,format:v.format});else throw new Error('Unknown template action');
  } else if(command==='google') {
    if(['compile','notes'].includes(action)){const scene=await json(v.file),deck=await json(v.template);if(action==='compile')await requireSceneDesign(scene,v['design-project']);const plan=action==='compile'?compileGoogleScene(scene,deck,{localImages:v['local-images']}):compileGoogleNotes(scene,deck);await saveJson(v.output,plan);result={output:v.output,requests:plan.requests.length,notesPending:plan.notesPending,localImages:plan.localImages,limitations:plan.limitations};}
    else if(action==='verify'){const scene=await json(v.file),after=await json(v.template);result={...verifyGoogleSceneReadback(scene,after),...(v.source?verifyGooglePreservation(scene,await json(v.source),after):{})};}
    else if(action==='snapshot'){const deck=await snapshotDeck(v['file-id'],await googleSession());await saveJson(v.output,deck);result={output:v.output,slides:deck.slides.length,revision:deck.revisionId};}
    else if(action==='copy')result=await copyGoogleDeck(v['file-id'],v.name,await googleSession());
    else if(action==='previews')result=await nativePreviews({fileId:v['file-id'],output:v.output});else throw new Error('Unknown Google action');
  } else if(command==='layouts') {
    const { searchRecipes } = await import('./lib/layouts.mjs');
    result=searchRecipes({query:v.query,id:v.id,limit:v.limit?Number(v.limit):3});
  }
  else if(command==='drive') {
    if(action==='check')result=await checkDriveAccess();else if(action==='export')result=await exportDeck({fileId:v['file-id'],output:v.output});else if(action==='import')result=await importDeck({file:v.file,name:v.name,folderId:v['folder-id']});else if(action==='pool')result=await (await import('./lib/preview-pool.mjs')).poolStatus();else throw new Error('Unknown Drive action');
  } else if(command==='review') {
    const { prepareReview, finalizeReview, markReview, assessReview, inspectReview, reviewPackets } = await import('./lib/slide-review.mjs');
    result=v.finalize?await finalizeReview({output:v.output,revision:v.revision,note:v.note}):v.mark?await markReview({output:v.output,revision:v.revision,numbers:slideNumbers(v.mark),note:v.note,status:v.status}):v.assessment?await assessReview({output:v.output,revision:v.revision,assessment:await json(v.assessment)}):v.slide?await inspectReview({output:v.output,slide:v.slide}):v.packets?await reviewPackets({output:v.output}):await prepareReview({reviewContextFile:v['review-context'],renderer:v.renderer,fileId:v['file-id'],newPreviewFile:v['new-preview-file'],poolSize:v['pool-size'],designProject:v['design-project'],nativeSnapshot:v['native-snapshot'],decisions:v.decisions,qualityReport:v['quality-report'],file:v.file,previews:v.previews,compiled:v.compiled,output:v.output,refresh:v.refresh,soffice:v.soffice,pdftoppm:v.pdftoppm,pdfinfo:v.pdfinfo});
  }
  else if(command==='icons'&&action==='copy')result=await pptxTool('icon-copy',[JSON.stringify(await json(v.plan))]);
  else if(command==='install')result=await (await import('./install.mjs')).install({home:v.home,shared:v.shared,dryRun:v['dry-run'],dependencies:true});
  else if(command==='doctor'){
    // Which installation answered: the stable address to run helpers from, and the version behind it now.
    const {runtime,runtimeVersion:installedVersion}=await runtimeVersion();
    result={runtime,runtimeVersion:installedVersion,...await (await import('./lib/doctor.mjs')).diagnose({format:v.format}),google:v['google-check']?{drive:await checkDriveAccess(),native:v['file-id']?await probeGooglePresentation(v['file-id']):'untested: provide --file-id'}:'not checked'};
  } else throw new Error(`Unknown command "${command}". ${seeHelp}`);
  // Compact: every result is read by an agent, and a parser needs no indentation.
  console.log(JSON.stringify(result));
  if(result?.preserved===false||result?.coverage?.complete===false)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(await realpath(resolve(process.argv[1])).catch(()=>resolve(process.argv[1]))).href)main().catch(error=>{console.error(error.message+(error.code==='ERR_INVALID_ARG_TYPE'?`\nCheck the command and its options. ${seeHelp}`:''));process.exitCode=1;});
