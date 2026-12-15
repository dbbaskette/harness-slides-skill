import {existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {exec,json,toolPath,sandboxHint} from './common.mjs';
// The engine's own packages, loaded as a build loads them: a folder that is there but broken is as good as missing.
async function packages(load){
  const {dependencies}=await json(new URL('../../package.json',import.meta.url)),missing=[];
  for(const name of Object.keys(dependencies))try{await load(name);}catch{missing.push(name);}
  return {available:!missing.length,...(missing.length?{missing,next:`Install them: cd "${fileURLToPath(new URL('../../',import.meta.url))}" && npm ci --omit=dev --ignore-scripts`}:{})};
}
// The studio serves its page from this computer; a command sandbox can refuse that.
const listens=()=>new Promise(done=>{const server=createServer();server.once('error',error=>done({available:false,reason:error.code,next:sandboxHint('opening a local port')}));server.listen(0,'127.0.0.1',()=>server.close(()=>done({available:true})));});
export async function diagnose({format,env=process.env,run=exec,load=name=>import(name),listen=listens}={}){
  if(format&&!['pptx','google-slides'].includes(format))throw new Error('Doctor --format is pptx or google-slides');
  const prepared=resolve('.harness-slides','test-python','bin','python'),testPython=env.HARNESS_IMAGE_TEST_PYTHON??(existsSync(prepared)?prepared:'python3');
  const commands={python3:{path:'python3',args:['--version']},soffice:{path:env.HARNESS_SOFFICE??'soffice',args:['--version']},pdftoppm:{path:env.HARNESS_PDFTOPPM??'pdftoppm',args:['-v']},pdfinfo:{path:env.HARNESS_PDFINFO??'pdfinfo',args:['-v']},gcloud:{path:'gcloud',args:['--version']},pillow:{path:testPython,args:['-c','import PIL; print(PIL.__version__)']}};
  const tools={};for(const [name,{path,args}] of Object.entries(commands))try{const r=await run(path,args,{timeout:10000});tools[name]={path:toolPath(path,env.PATH),available:true,version:(r.stdout||r.stderr).split('\n')[0]};}catch{tools[name]={path,available:false};}
  tools.packages=await packages(load);tools.localPort=await listen();
  const routes={authoring:{requires:['python3','packages']},studio:{requires:['localPort']},localNativeReview:{requires:['python3','soffice','pdftoppm','pdfinfo'],rendering:`not checked: doctor only asks LibreOffice for its version. ${sandboxHint('LibreOffice rendering')}`},googleNativeReview:{requires:['python3','gcloud','pdftoppm','pdfinfo'],authorization:'not checked: doctor does not test Google sign-in. Run drive check to confirm this computer can reach Google Drive'},imageWorkerTests:{requires:['python3','pillow']}};
  for(const route of Object.values(routes)){route.missing=route.requires.filter(name=>!tools[name].available);route.ready=route.missing.length===0;}
  return {node:process.version,tools,routes,selectedReview:format==='google-slides'?'googleNativeReview':format==='pptx'?'localNativeReview':null,next:'Local review needs LibreOffice and Poppler; Google review needs authorized Drive access and Poppler. Image tests need Pillow; maintainers install it with npm run test:setup.'};
}
