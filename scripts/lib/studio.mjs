import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { loadWorkspace, workspacePowerPoint, saveScene, restoreVersion, buildWorkspace, loadedWorkspaceStatus } from './workspace.mjs';
import { renderSceneHtml, sceneRenderer, codeSpans, withCodeTicks } from './scene.mjs';
import {batch,applySceneEdits,dataFields,editNote,changed} from './studio-edits.mjs';
import {comparisonRenderer} from './studio-render.mjs';
import {chartRenderer} from './chart-preview.mjs';
import { escape, hash, regularInside } from './common.mjs';
import {isCompositionProject,compositionPowerPoint,loadCompositionProject,loadedCompositionStatus,editCompositionProject,restoreCompositionProject,buildCompositionProject,editableCompositionObjects,chartCaptions} from './composition-project.mjs';

// The editor and its sandboxed preview come from the same verified version.
// Keep the full scene on the existing /state route for API clients.
function editorView({scene, composition}, preview, renderer, connectors = []) {
  // Compiling appends source provenance to the rendered notes. Edit only the
  // original notes or every recompile would duplicate that provenance.
  const notes = new Map((composition ?? scene).slides.map(s => [s.id, s.notes ?? '']));
  const captions = composition ? chartCaptions(composition) : new Map();
  const data = e => captions.has(e.id) && dataFields(e) ? {...dataFields(e),source:captions.get(e.id)} : dataFields(e);
  // An unlabelled connector is known by what it joins.
  const joined = new Map(connectors.map(({id,from,to})=>[id,[from,to]]));
  const heading = (elements,id) => (elements.find(e=>e.id===id)?.text ?? elements.find(e=>e.id===id+'_text')?.text)?.split('\n')[0];
  const name = (e,elements) => {
    if (e.type === 'chart') return e.title || e.series[0].name;
    const ends = joined.get(e.id)?.map(id=>heading(elements,id));
    return ends?.every(Boolean) ? ends.join(' → ') : undefined;
  };
  const slides=scene.slides.map(({id,title,elements})=>({
    id,title,notes:notes.get(id) ?? '',elements:elements.map(e=>({
      id:e.id,type:e.type,role:e.role,data:data(e),chartType:e.chartType,text:withCodeTicks(e),alt:e.alt,label:name(e,elements),
      x:e.x,y:e.y,width:e.width,height:e.height
    }))
  }));
  return {
    scene:{title:scene.title,mode:scene.mode,canvas:scene.canvas,slides},
    preview:renderer.html([scene.slides[0]]).replace('</html>',()=>preview+'</html>')
  };
}

// Thumbnail requests share the verified inventory instead of rereading every
// version and every asset per image. Check the bytes we actually send.
async function assetInventory(w) {
  if (!w.compiled) return {base:w.root,assets:new Map(Object.entries(w.manifest.assets ?? {}))};
  const report = JSON.parse(await readFile(await regularInside(w.compiled,'compose-report.json')));
  return {base:w.compiled,assets:new Map((report.inputs.assets ?? []).map(a=>[a.path,a.sha256]))};
}

// The room the PowerPoint file leaves around text in a box, so the draft breaks lines where the file does.
async function shapeInset(w) {
  if (!w.compiled) return;
  return JSON.parse(await readFile(await regularInside(w.compiled,'brand-contract.json'))).design?.slides?.spacing?.inset ?? 16;
}

async function connectors(w) {
  return w.compiled ? JSON.parse(await readFile(await regularInside(w.compiled,'structure.json'))).connectors : undefined;
}

export async function startStudio({root,port=0}) {
  const composition=await isCompositionProject(root);
  const powerPoint = composition ? compositionPowerPoint : workspacePowerPoint;
  const load=composition?loadCompositionProject:loadWorkspace;
  const status=composition?loadedCompositionStatus:loadedWorkspaceStatus;
  const restore=composition?restoreCompositionProject:restoreVersion;
  const build=expectedDigest=>composition?buildCompositionProject(root,expectedDigest):buildWorkspace({root,expectedDigest});
  const [shell,preview]=await Promise.all(['studio.html','studio-preview.html'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  const previewScript = preview.replace('/*CODE_SPANS*/', () => codeSpans.toString())
    .replace('/*CHART*/', () => 'const chartPreview = (' + chartRenderer.toString() + ')(' + escape.toString() + ');');
  const render = comparisonRenderer();
  let snapshot;
  try { await load(root); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw Object.assign(new Error('No draft to open in ' + root + '. Pass --project the folder that compose compile or workspace init made.'),{code:'ENOENT',path:error.path});
  }
  const token=randomBytes(24).toString('hex'),prefix=`/${token}`;
  const server=createServer(async(req,res)=>{
    const send=(status,body,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; frame-src 'self'; connect-src 'self'"});res.end(type==='application/json'?JSON.stringify(body):body);};
    try {
      if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))return send(403,{error:'Loopback only'});
      if(req.headers.host!==`127.0.0.1:${server.address().port}`)return send(403,{error:'Invalid host'});
      const url=new URL(req.url,'http://localhost');
      if(!url.pathname.startsWith(prefix+'/')&&url.pathname!==prefix)return send(404,{error:'Unknown workspace'});
      const path=url.pathname.slice(prefix.length);
      if(req.method==='GET'&&['','/'].includes(path))return send(200,shell.replace('WORKSPACE_BASE',prefix+'/'),'text/html; charset=utf-8');
      if(req.method==='GET'&&path==='/state'){
        const w=await load(root),editor=url.searchParams.has('editor');
        if (editor) snapshot = {current:w.current,scene:w.scene,connectors:await connectors(w),renderer:sceneRenderer(w.scene,{lazyImages:true,shapeInset:await shapeInset(w)}),...await assetInventory(w)};
        return send(200,{
          ...(editor?editorView(w,previewScript,snapshot.renderer,snapshot.connectors):{scene:w.scene}),
          current:w.current,versions:editor?w.versions.map(({id,note,createdAt})=>({id,note,createdAt})):w.versions,
          kind:composition?'composition':'scene',editable:composition?editableCompositionObjects(w.composition):null,
          format:w.manifest.format??'pptx',status:await status(w)
        });
      }
      if (req.method === 'GET' && path === '/slides') {
        // Immutable editor snapshot. A newer editor can invalidate this cache but
        // must never substitute its slides into a different draft.
        if (!snapshot || url.searchParams.get('version') !== snapshot.current.id ||
            url.searchParams.get('digest') !== snapshot.current.sceneDigest) return send(409,{stale:true,error:'The draft changed. Reload before loading more slides.'});
        const indices = url.searchParams.get('pages')?.split(',').map(Number);
        if (!indices?.length || indices.length > 24 || indices.some(i=>!Number.isInteger(i) || !snapshot.scene.slides[i])) throw new Error('Unknown slide');
        return send(200,{pages:indices.map(i=>[i,snapshot.renderer.section(snapshot.scene.slides[i])])});
      }
      if (req.method === 'GET' && path === '/download') {
        const w = await load(root);
        const {current, scene} = w;
        if (url.searchParams.get('version') !== current.id || url.searchParams.get('digest') !== current.sceneDigest) {
          return send(409, {stale:true,error:'The draft changed. Reload before downloading.'});
        }
        const bytes = await powerPoint(w);
        const tail = '-' + current.id.replace(/[^a-zA-Z0-9_-]/g, '') + '-draft.pptx';
        const ascii = scene.title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 72) || 'slides';
        const full = [...scene.title.replace(/[\p{P}\p{S}\p{C}\s]+/gu, '-').replace(/^-+|-+$/g, '')].slice(0, 72).join('') || 'slides';
        res.setHeader('Content-Disposition', 'attachment; filename="' + ascii + tail + '"; filename*=UTF-8\'\'' + encodeURIComponent(full + tail));
        return send(200, bytes, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      }
      if(req.method==='GET'&&path==='/status')return send(200,await status(await load(root)));
      if (req.method === 'GET' && /^\/(assets|inputs\/images)\/[\w.-]+\.(png|jpe?g|svg)$/.test(path)) {
        const {base,assets} = snapshot ?? await assetInventory(await load(root));
        const name = path.slice(1);
        if (!assets.has(name)) return send(404,{error:'Unknown image'});
        const bytes = await readFile(await regularInside(base,name));
        if (hash(bytes) !== assets.get(name)) throw new Error('Workspace image changed. Rebuild from the original input.');
        return send(200,bytes,name.endsWith('.svg')?'image/svg+xml':name.endsWith('.png')?'image/png':'image/jpeg');
      }
      if(req.method==='GET'&&path==='/preview'){
        return send(200,renderSceneHtml((await load(root)).scene),'text/html; charset=utf-8');
      }
      if(req.method!=='POST')return send(405,{error:'Method not allowed'});
      if(req.headers.origin!==`http://127.0.0.1:${server.address().port}`)return send(403,{error:'Same-origin requests required'});
      if(!req.headers['content-type']?.startsWith('application/json'))return send(415,{error:'JSON required'});
      const chunks=[];
      let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;
        if(bytes>1024*1024)throw new Error('Request too large');
        chunks.push(chunk);
      }
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
      if (path === '/compare') {
        const w = await load(root);
        if (data.version !== w.current.id || data.expectedDigest !== w.current.sceneDigest) throw changed('Draft changed. Reload before comparing.');
        const index = w.scene.slides.findIndex(s=>s.id===data.slide);
        if (index < 0) throw new Error('Unknown slide');
        const bytes = await powerPoint(w);
        const image = await render(bytes,index+1,w.scene.slides.length);
        const latest = await load(root);
        if (latest.current.id !== w.current.id || latest.current.sceneDigest !== w.current.sceneDigest) throw changed('Draft changed during rendering. Reload before comparing.');
        return send(200,image,'image/png');
      }
      if (path === '/edit') {
        if (composition) return send(200,await editCompositionProject({...data,root}));
        const {scene} = await loadWorkspace(root), edits = batch(data);
        const note = editNote(scene,edits);
        applySceneEdits(scene,edits);
        return send(200,await saveScene({root,scene,expectedDigest:data.expectedDigest,note}));
      }
      if(path==='/restore')return send(200,await restore({...data,root}));
      if(path==='/build')return send(200,await build(data.expectedDigest));
      return send(404,{error:'Unknown operation'});
    }catch(error){return send(error.stale?409:400,{error:error.message,...(error.stale?{stale:true}:{})});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return {server,url:`http://127.0.0.1:${server.address().port}${prefix}/`,close:()=>new Promise(resolve=>server.close(resolve))};
}
