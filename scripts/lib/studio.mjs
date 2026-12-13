import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { loadWorkspace, saveScene, restoreVersion, buildWorkspace, loadedWorkspaceStatus } from './workspace.mjs';
import { renderSceneHtml, codeSpans, withCodeTicks } from './scene.mjs';
import { regularInside } from './common.mjs';
import {isCompositionProject,loadCompositionProject,loadedCompositionStatus,editCompositionProject,restoreCompositionProject,buildCompositionProject,editableCompositionObjects} from './composition-project.mjs';

// The editor and its sandboxed preview come from the same verified version.
// Keep the full scene on the existing /state route for API clients.
function editorView(scene, preview) {
  const slides=scene.slides.map(({id,title,elements})=>({
    id,title,elements:elements.map(e=>({
      id:e.id,type:e.type,role:e.role,text:withCodeTicks(e),alt:e.alt,
      x:e.x,y:e.y,width:e.width,height:e.height
    }))
  }));
  return {
    scene:{title:scene.title,mode:scene.mode,canvas:scene.canvas,slides},
    preview:renderSceneHtml(scene,{lazyImages:true}).replace('</html>',preview+'</html>')
  };
}

export async function startStudio({root,port=0}) {
  const composition=await isCompositionProject(root);
  const load=composition?loadCompositionProject:loadWorkspace;
  const status=composition?loadedCompositionStatus:loadedWorkspaceStatus;
  const restore=composition?restoreCompositionProject:restoreVersion;
  const build=expectedDigest=>composition?buildCompositionProject(root,expectedDigest):buildWorkspace({root,expectedDigest});
  const [shell,preview]=await Promise.all(['studio.html','studio-preview.html'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  await load(root);
  const token=randomBytes(24).toString('hex'),prefix=`/${token}`;
  const server=createServer(async(req,res)=>{
    const send=(status,body,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; frame-src 'self'; connect-src 'self'"});res.end(type==='application/json'?JSON.stringify(body):body);};
    try {
      if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))return send(403,{error:'Loopback only'});
      if(req.headers.host!==`127.0.0.1:${server.address().port}`)return send(403,{error:'Invalid host'});
      const url=new URL(req.url,'http://localhost');
      if(!url.pathname.startsWith(prefix+'/')&&url.pathname!==prefix)return send(404,{error:'Unknown workspace'});
      const path=url.pathname.slice(prefix.length);
      if(req.method==='GET'&&['','/'].includes(path))return send(200,shell.replace('WORKSPACE_BASE',prefix+'/'),'text/html; charset=utf-8');
      if(req.method==='GET'&&path==='/state'){
        const w=await load(root),editor=url.searchParams.has('editor');
        return send(200,{
          ...(editor?editorView(w.scene,preview):{scene:w.scene}),
          current:w.current,versions:editor?w.versions.map(({id,note})=>({id,note})):w.versions,
          kind:composition?'composition':'scene',editable:composition?editableCompositionObjects(w.composition):null,
          format:w.manifest.format??'pptx',status:await status(w)
        });
      }
      if(req.method==='GET'&&path==='/status')return send(200,await status(await load(root)));
      if(composition&&req.method==='GET'&&/^\/assets\/[\w.-]+$/.test(path)){
        const w=await load(root),report=JSON.parse(await readFile(await regularInside(w.compiled,'compose-report.json'),'utf8')),name=path.slice(1);
        if(!report.inputs.assets.some(a=>a.path===name))return send(404,{error:'Unknown image'});
        return send(200,await readFile(await regularInside(w.compiled,name)),name.endsWith('.svg')?'image/svg+xml':name.endsWith('.png')?'image/png':'image/jpeg');
      }
      if(req.method==='GET'&&/^\/inputs\/images\/[a-f0-9]{64}\.(png|jpg|jpeg|svg)$/.test(path)) {
        const w=await loadWorkspace(root),name=path.slice(1);
        if(!w.manifest.assets?.[name])return send(404,{error:'Unknown image'});
        return send(200,await readFile(await regularInside(root,name)),path.endsWith('.svg')?'image/svg+xml':path.endsWith('.png')?'image/png':'image/jpeg');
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
      if(path==='/edit') {
        if(composition)return send(200,await editCompositionProject({...data,root}));
        const {scene}=await loadWorkspace(root);
        let e;
        for(const slide of scene.slides){
          e=slide.elements.find(item=>item.id===data.id);
          if(e)break;
        }
        if(!e)throw new Error('Unknown object');
        if(!data.fields||Object.keys(data.fields).some(k=>!['text','x','y','width','height'].includes(k)))throw new Error('Edit text and geometry only');
        // Edited words take code spans in backticks, as an author writes them. Words sent back as they were shown are
        // left alone, so a scene's own literal backticks survive a geometry save. A title takes no code span.
        const {text,...geometry}=data.fields;Object.assign(e,geometry);
        if(text!==undefined&&text!==withCodeTicks(e)){const words=codeSpans(text);if(words.code.length&&e.role==='title')throw new Error('A title is a plain-English claim: name the setting in words, and show the field, command or file name as a code span in the slide body');e.text=words.text;if(words.code.length)e.code=words.code;else delete e.code;}
        return send(200,await saveScene({root,scene,expectedDigest:data.expectedDigest,note:`Edited ${e.id}`}));
      }
      if(path==='/restore')return send(200,await restore({...data,root}));
      if(path==='/build')return send(200,await build(data.expectedDigest));
      return send(404,{error:'Unknown operation'});
    }catch(error){return send(400,{error:error.message});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return {server,url:`http://127.0.0.1:${server.address().port}${prefix}/`,close:()=>new Promise(resolve=>server.close(resolve))};
}
