import test from 'node:test';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {join} from 'node:path';
import {renderSceneHtml} from '../scripts/lib/scene.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {initWorkspace,loadWorkspace,saveScene,restoreVersion} from '../scripts/lib/workspace.mjs';
import {startStudio} from '../scripts/lib/studio.mjs';
import {editNote} from '../scripts/lib/studio-edits.mjs';
import {compileCompositionFile} from '../scripts/lib/compose-file.mjs';
import {loadCompositionProject} from '../scripts/lib/composition-project.mjs';
import {sceneFixture,temporary} from './fixtures.mjs';

// Chrome drops input that arrives in the first moments of a new frame; no person clicks that soon.
const painted=page=>page.waitForTimeout(150);

async function fixture(t) {
  const dir=await temporary(t),root=join(dir,'workspace'),scene=await sceneFixture();
  scene.slides[0].elements[1].text='Press `q` · <script>never run</script>';
  await writeFile(join(dir,'fixture.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="14"/></svg>');
  scene.slides[0].elements.push({id:'image_test',type:'image',src:'fixture.svg',alt:'Fixture',x:10,y:10,width:32,height:32});
  await initWorkspace({root,scene,format:'pptx',base:dir});
  const studio=await startStudio({root});
  t.after(()=>studio.close());
  return {root,url:studio.url};
}

test('studio uses one verified editor snapshot, a sandboxed preview and keyboard controls',async t=>{
  const {url}=await fixture(t);
  const page=await(await fetch(url)).text();
  assert.match(page,/<h1>Harness Slides<\/h1>/);
  assert.match(page,/Draft preview/);
  assert.doesNotMatch(page,/Claude|WORKSPACE_BASE/);
  assert.match(page,/<p id="selection" aria-live="polite">/);
  assert.match(page,/:focus-visible\{/);
  assert.match(page,/@media \(max-width:900px\)/);
  assert.match(page,/Width \(points\)/);
  assert.match(page,/Height \(points\)/);
  assert.match(page,/<button id="save" [^>]*disabled>/);
  assert.match(page,/sandbox="allow-scripts"/);
  new Script(page.match(/<script>([\s\S]*)<\/script>/)[1]);
  const {preview,scene,current,status}=await(await fetch(url+'state?editor')).json();
  assert.equal(status.sceneDigest,current.sceneDigest);
  assert.match(preview,/&lt;script&gt;never run/);
  assert.equal(scene.slides[0].elements[1].text,'Press \\`q\\` · <script>never run</script>');
  const script=preview.match(/<script>([\s\S]*)<\/script>/)[1];
  new Script(script);
  assert.match(script,/tabIndex = 0/);
  assert.match(script,/event.key === 'Enter' \|\| event.key === ' '/);
});

test('a stale build and a restore from an altered historical scene both fail',async t=>{
  const {root,url}=await fixture(t),w=await loadWorkspace(root);
  w.scene.slides[0].elements[0].text='Changed';
  const second=await saveScene({root,scene:w.scene,expectedDigest:w.current.sceneDigest});
  const response=await fetch(url+'build',{method:'POST',headers:{Origin:new URL(url).origin,'Content-Type':'application/json'},body:JSON.stringify({expectedDigest:w.current.sceneDigest})});
  assert.equal(response.status,409);
  const refusal=await response.json();
  assert.equal(refusal.stale,true);
  assert.match(refusal.error,/Reload before building/);
  await writeFile(join(root,'versions',w.current.id,'scene.json'),JSON.stringify(w.scene));
  await assert.rejects(restoreVersion({root,id:w.current.id,expectedDigest:second.sceneDigest}),/Saved version changed/);
  assert.equal((await loadWorkspace(root)).versions.length,2);
});

test('phone navigation, selection, failed edits and keyboard save preserve the working slide',{skip:process.env.HARNESS_BROWSER_TESTS!=='1'},async t=>{
  const {root,url}=await fixture(t);
  const {chromium}=await import('playwright'),browser=await chromium.launch({channel:process.env.HARNESS_BROWSER_CHANNEL});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:820}});
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const frame=page.frameLocator('#preview');
  const first=frame.locator('[data-object-id="story_input"]');
  await first.waitFor();
  await painted(page);
  await first.press('Enter');
  const picture=frame.locator('img');
  await picture.evaluate(img=>img.decode());
  assert.equal(await picture.evaluate(img=>img.naturalWidth),32);
  const field=page.locator('#text');
  await page.locator('#text:enabled').waitFor();
  assert.match(await field.inputValue(),/\\`q\\`/);
  await field.fill('My unsaved words');
  await frame.locator('[data-object-id="story_review"]').click();
  await page.waitForFunction(()=>document.querySelector('#text').value==='Visual review');
  assert.equal(await field.inputValue(),'Visual review');
  await page.locator('#next').click();
  await page.locator('#previous').click();
  await first.press('Enter');
  await page.locator('#text:enabled').waitFor();
  assert.equal(await field.inputValue(),'My unsaved words');
  assert.equal(await page.locator('#build').isDisabled(),true);
  await page.locator('#reset').click();
  await page.locator('#next').click();
  await page.locator('#objects button').first().click();
  await page.locator('#width').fill('960');
  await page.locator('#save').click();
  await page.getByText(/exceeds slide bounds/).waitFor();
  assert.equal(await page.locator('#width').inputValue(),'960');
  await page.locator('#reset').click();
  await field.fill('A revised second slide');
  await field.press('Control+s');
  await page.getByText('Saved as version 2.').waitFor();
  await frame.locator('section.active').getByText('A revised second slide').waitFor();
  assert.equal(await page.locator('#count').textContent(),'2 of 2');
  assert.equal(await page.locator('#save').isDisabled(),true);
  assert.equal((await loadWorkspace(root)).versions.length,2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const box=await frame.locator('section.active').boundingBox();
  assert.ok(box.x>=0&&box.x+box.width<=390);
});

test('chart proofs escape labels, handle signed and zero values, and fall back for incompatible axes',async()=>{
  const scene=await sceneFixture();
  const row={name:'<script>unsafe</script>',labels:['A','B','C'],values:[-3,0,8]};
  const chart={type:'chart',id:'chart_proof',x:80,y:80,width:800,height:300,source:'example',chartType:'bar',series:[row]};
  scene.slides[0].elements=[chart];
  const html=()=>{
    const text=renderSceneHtml(scene);
    assert.doesNotMatch(text,/NaN|Infinity|<script>/);
    assert.match(text,/&lt;script&gt;/);
    return text;
  };
  assert.equal(html().match(/<rect /g).length,3);
  row.values=[0,0,0];
  chart.chartType='line';
  assert.match(html(),/<polyline /);
  row.values=[0,2,3];
  chart.chartType='pie';
  assert.equal(html().match(/stroke-dasharray=/g).length,2);
  chart.chartType='bar';
  chart.series.push({...row,labels:['one','two','three']});
  assert.doesNotMatch(html(),/<svg[^>]*role="img"/);
  assert.match(html(),/two 2/);
});

test('find, preview, drag, discard, save notes and download the current draft',{skip:process.env.HARNESS_BROWSER_TESTS!=='1'},async t=>{
  const root=join(await temporary(t),'workspace');
  await initWorkspace({root,scene:await sceneFixture(),format:'pptx'});
  const studio=await startStudio({root});
  t.after(()=>studio.close());
  const {chromium}=await import('playwright'),browser=await chromium.launch({channel:process.env.HARNESS_BROWSER_CHANNEL});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(studio.url);
  const frame=page.frameLocator('#preview'),input=frame.locator('[data-object-id="story_input"]');
  await input.waitFor();
  await painted(page);
  await input.click();
  const field=page.locator('#text');
  await field.fill('Run `scope` <b>now</b>');
  await input.locator('code').waitFor();
  assert.equal(await input.textContent(),'Run scope <b>now</b>');
  assert.equal((await loadWorkspace(root)).scene.slides[0].elements[1].text,'Source documents');
  const box=await input.boundingBox();
  await page.mouse.move(box.x+10,box.y+10);
  await page.mouse.down();
  await page.mouse.move(box.x+50,box.y+25,{steps:4});
  await page.mouse.up();
  await page.waitForFunction(()=>Number(document.querySelector('#x').value)>60);
  await page.locator('#reset').click();
  await frame.getByText('Source documents',{exact:true}).waitFor();
  assert.equal(await page.locator('#x').inputValue(),'60');
  await page.keyboard.press('/');
  const search=page.locator('#search');
  await search.fill('no such content');
  await frame.locator('#empty').waitFor();
  await search.fill('typography');
  await page.getByText('1 of 2',{exact:true}).waitFor();
  await frame.locator('article:visible').click();
  await page.getByText('2 of 2',{exact:true}).waitFor();
  await page.locator('#notes-tab').click();
  await field.fill('Only in speaker notes');
  await field.press('Control+s');
  await page.getByText('Saved as version 2.').waitFor();
  const w=await loadWorkspace(root);
  assert.equal(w.scene.slides[1].notes,'Only in speaker notes');
  await page.locator('#browse').click();
  await search.fill('only in speaker');
  await page.getByText('1 of 2',{exact:true}).waitFor();
  await search.press('Escape');
  await page.locator('#build').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('Download draft',{exact:true}).click()]);
  const path=join(root,'versions',w.current.id,'build/deck.pptx');
  assert.deepEqual(await readFile(await download.path()),await readFile(path));
  await writeFile(path,'tamper');
  await page.locator('#build').click();
  await page.getByText(/Built artifact changed/).waitFor();
});

const example = async()=>JSON.parse(await readFile(new URL('../examples/scene.json',import.meta.url)));
async function openEditor(t,scene) {
  const root=join(await temporary(t),'workspace');
  await initWorkspace({root,scene,format:'pptx'});
  const studio=await startStudio({root});
  t.after(()=>studio.close());
  const {chromium}=await import('playwright'),browser=await chromium.launch({channel:process.env.HARNESS_BROWSER_CHANNEL});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(studio.url);
  const frame=page.frameLocator('#preview');
  await frame.locator('section.active').waitFor();
  await painted(page);
  return {root,page,frame,url:studio.url};
}
const browserTest={skip:process.env.HARNESS_BROWSER_TESTS!=='1'};
test('batch edits survive navigation, undo and redo, then save one version with editable data',browserTest,async t=>{
  const {root,page,frame}=await openEditor(t,await example());
  await frame.locator('[data-object-id="story_title"]').click();
  await page.locator('#text').fill('A single version');
  await page.locator('#next').click();
  await frame.locator('table').click();
  await page.getByLabel('Row 2, column 2').fill('Check <style>');
  await frame.getByText('Check <style>').waitFor();
  await page.locator('#next').click();
  await frame.locator('.chart').click();
  await page.getByLabel('Value 1, series 1').fill('45');
  await frame.locator('svg text').filter({hasText:/^45$/}).waitFor();
  await page.getByLabel('Axis units').fill('hours');
  await page.getByLabel('Chart source').fill('Survey');
  await page.locator('#notes-tab').click();
  await page.locator('#text').fill('Explain the data');
  await page.locator('#text').press('Control+z');
  assert.equal(await page.locator('#text').inputValue(),'');
  await page.locator('#undo').click();
  assert.equal(await page.getByLabel('Chart source').inputValue(),'brief:example-data');
  await page.locator('#redo').click();
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await page.locator('#text').inputValue(),'Explain the data');
  await page.getByText('4 unsaved items').waitFor();
  await page.locator('#browse').click();
  await page.locator('#search').fill('Check <style>');
  await frame.locator('article:visible table').getByText('Check <style>').waitFor();
  await frame.locator('article:visible').click();
  assert.equal((await loadWorkspace(root)).versions.length,1);
  await page.locator('#save').click();
  await page.getByText('Saved as version 2.').waitFor();
  const w=await loadWorkspace(root);
  assert.equal(w.versions.length,2);
  const [first,second,third]=w.scene.slides;
  assert.equal(first.title,'A single version');
  assert.equal(second.elements[1].rows[1][1],'Check <style>');
  assert.equal(third.elements[1].units,'hours');
  assert.equal(third.elements[1].source,'Survey');
  assert.equal(third.elements[1].series[0].values[0],45);
  assert.equal(third.notes,'Explain the data');
});

test('invalid batch is atomic and stale saves preserve edits on both slides',browserTest,async t=>{
  const {root,page,frame}=await openEditor(t,await example());
  await frame.locator('[data-object-id="story_title"]').click();
  await page.locator('#text').fill('Still here');
  await page.locator('#next').click();
  await frame.locator('table').click();
  await page.locator('#width').fill('960');
  await page.locator('#save').click();
  await page.getByText(/exceeds slide bounds/).waitFor();
  const w=await loadWorkspace(root);
  assert.equal(w.versions.length,1);
  w.scene.slides[0].notes='Saved elsewhere';
  await saveScene({root,scene:w.scene,expectedDigest:w.current.sceneDigest});
  await page.locator('#width').fill('700');
  await page.locator('#save').click();
  await page.getByText(/someone saved/).waitFor();
  await page.locator('#previous').click();
  await frame.getByText('Still here').waitFor();
  assert.equal(await page.locator('#dirty').textContent(),'2 unsaved items');
  assert.equal((await loadWorkspace(root)).versions.length,2);
});

test('100-slide overview mounts only visible thumbnails and searches unloaded data',browserTest,async t=>{
  const scene=await example(), sample=scene.slides[0];
  scene.slides=Array.from({length:100},(_,i)=>({...sample,id:'slide_'+i,notes:'Keyword '+i+' here',
    elements:sample.elements.map(e=>({...e,id:e.id+'_'+i}))}));
  const {page,frame,url}=await openEditor(t,scene);
  const snapshot=await (await fetch(url+'state?editor')).json();
  assert.equal(snapshot.preview.match(/<section /g).length,1);
  assert.equal((await fetch(url+'slides?pages=1&digest=wrong')).status,409);
  await page.keyboard.press('/');
  await frame.locator('article:nth-of-type(2) section').waitFor();
  assert.ok(await frame.locator('section').count()<40);
  await page.locator('#search').fill('keyword 99 here');
  await frame.locator('[data-object-id="story_title_99"]').waitFor();
  await frame.locator('article:visible').click();
  await frame.locator('section.active [data-object-id="story_title_99"]').waitFor();
  assert.equal(await frame.locator('section').count(),1);
});

test('native comparison tracks pending changes, rejects replaced decks and creates no review receipt',
  {skip:browserTest.skip || process.env.HARNESS_RENDER_TESTS!=='1'},async t=>{
  const {root,page,frame}=await openEditor(t,await example());
  await page.locator('#compare').click();
  await page.locator('#native-image').waitFor({timeout:45000});
  assert.ok(await page.locator('#native-image').evaluate(async el=>{await el.decode();return el.naturalWidth>=1000;}));
  await frame.locator('[data-object-id="story_title"]').click();
  await page.locator('#text').fill('Before saving');
  await page.getByText(/Before edits/).waitFor();
  await page.locator('#compare').click();
  const dir=join(root,'versions/v000001/build');
  await assert.rejects(readFile(join(dir,'review/review.json')), {code:'ENOENT'});
  await writeFile(join(dir,'deck.pptx'),'tampered');
  await page.locator('#compare').click();
  await page.locator('#render-status').filter({hasText:/Built artifact changed/}).waitFor();
  assert.equal(await page.locator('#native-image').isVisible(),false);
});

test('saved redesigns and linked chart data cannot be changed through a bulk edit',async t=>{
  for (const mode of ['redesign','new']) {
    const root=join(await temporary(t),'workspace'),scene=await example();
    scene.mode=mode;
    const chart=scene.slides[2].elements[1];
    chart.sheetsChart={spreadsheetId:'external_sheet',chartId:7};
    await initWorkspace({root,scene,format:'pptx'});
    const studio=await startStudio({root});
    t.after(()=>studio.close());
    const {current,scene:editor}=await (await fetch(studio.url+'state?editor')).json();
    assert.equal(editor.slides[2].elements[1].data,undefined);
    const edit=async (id,fields)=>fetch(studio.url+'edit',{method:'POST',headers:{Origin:new URL(studio.url).origin,'Content-Type':'application/json'},
      body:JSON.stringify({expectedDigest:current.sceneDigest,edits:[{id:'story_title',fields:{x:55}},{id,fields}]})});
    assert.equal((await edit(chart.id,{data:{categories:['label'],series:[{name:'x',values:[1]}],units:'',source:'test'}})).status,400);
    if (mode==='redesign') {
      assert.equal((await edit('slide_story',{notes:'New notes'})).status,400);
      assert.equal((await edit('compare_table',{data:{rows:scene.slides[1].elements[1].rows}})).status,400);
    }
    assert.equal((await loadWorkspace(root)).versions.length,1);
  }
});

test('the thumbnail inventory rejects images changed after the editor opened',async t=>{
  const {url,root}=await fixture(t);
  const {scene}=await (await fetch(url+'state')).json();
  await (await fetch(url+'state?editor')).json();
  const src=scene.slides[0].elements.at(-1).src;
  assert.equal((await fetch(url+src)).status,200);
  await writeFile(join(root,src),'changed');
  assert.equal((await fetch(url+src)).status,400);
});

test('only a newer saved version offers a reload, and a refusal names the slide and its words',browserTest,async t=>{
  const {root,page,frame}=await openEditor(t,await example());
  await frame.locator('[data-object-id="story_input"]').click();
  await page.locator('#x').fill('9000');
  await page.locator('#save').click();
  await page.getByText(/^Slide 1, “Source documents”: x must be a number from 0 to 960$/).waitFor();
  assert.equal(await page.locator('#reload').isVisible(),false);
  await page.locator('#reset').click();
  const w=await loadWorkspace(root);
  w.scene.slides[0].notes='Saved elsewhere';
  await saveScene({root,scene:w.scene,expectedDigest:w.current.sceneDigest});
  await page.locator('#text').fill('My words');
  await page.locator('#save').click();
  await page.getByText(/someone saved/).waitFor();
  assert.equal(await page.locator('#reload').isVisible(),true);
});

test('version notes say what changed and where, not object IDs',async()=>{
  const scene=await example(),{slides}=scene,note=(...edits)=>editNote(scene,edits);
  assert.equal(note({id:'story_title',fields:{text:'x'}}),'Edited title on slide 1');
  assert.equal(note({id:slides[2].id,fields:{notes:'x'}}),'Edited notes on slide 3');
  assert.equal(note({id:'story_input',fields:{x:1}},{id:slides[2].id,fields:{notes:'x'}}),'Edited 2 items on slides 1 and 3');
});

async function composed(t) {
  const dir=await temporary(t),file=join(dir,'source.json'),root=join(dir,'compiled');
  await writeFile(file,JSON.stringify({version:1,title:'Bäckerei 东京: plan',slides:[
    {id:'steps_slide',title:'Two hands',sources:['brief:test'],canvas:{type:'stack',direction:'row',gap:'none',children:[{id:'step_bake',type:'box',text:'Bake'},{type:'spacer',weight:.3},{id:'step_send',type:'box',text:'Send'}]},connect:[{id:'edge_first',from:'step_bake',to:'step_send'}]},
    {id:'chart_slide',title:'Measured costs',sources:['brief:test'],canvas:{id:'chart_data',type:'chart',kind:'bar',data:{categories:['North','South'],series:[{name:'Costs',values:[10,20]}]}}}
  ]}));
  await compileCompositionFile({file,output:root});
  const studio=await startStudio({root});
  t.after(()=>studio.close());
  const post=(path,body)=>fetch(studio.url+path,{method:'POST',headers:{Origin:new URL(studio.url).origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {root,post,url:studio.url,state:async()=>(await fetch(studio.url+'state?editor')).json()};
}

test('a composed draft pads boxes as the file does, names connectors, and edits a chart title without inventing a source',async t=>{
  const {root,post,state}=await composed(t),first=await state();
  assert.match(first.preview,/data-object-id="step_bake"[^>]*;padding:16px"/);
  assert.match(first.preview,/data-object-id="steps_slide_title"[^>]*;align-items:flex-start"/);
  assert.equal(first.scene.slides[0].elements.find(e=>e.id==='edge_first').label,'Bake → Send');
  const chart=first.scene.slides[1].elements.find(e=>e.id==='chart_data');
  assert.equal(chart.data.source,'');
  assert.equal(chart.data.title,'');
  const saved=await post('edit',{expectedDigest:first.current.sceneDigest,id:chart.id,fields:{data:{...chart.data,title:'Cost by region'}}});
  assert.equal(saved.status,200);
  const w=await loadCompositionProject(root);
  assert.equal(w.composition.slides[1].canvas.title,'Cost by region');
  assert.equal(w.composition.slides[1].canvas.source,undefined);
  assert.equal(w.current.note,'Edited chart on slide 2');
});

test('a download keeps a title in any script',async t=>{
  const {post,url,state}=await composed(t),{current}=await state();
  assert.equal((await post('build',{expectedDigest:current.sceneDigest})).status,200);
  const header=(await fetch(url+'download?'+new URLSearchParams({version:current.id,digest:current.sceneDigest}))).headers.get('content-disposition');
  assert.equal(decodeURIComponent(header.match(/filename\*=UTF-8''(\S+)/)[1]),'Bäckerei-东京-plan-v000001-draft.pptx');
});

test('opening a folder with no draft says which folder to pass',async t=>{
  await assert.rejects(startStudio({root:join(await temporary(t),'nothing')}),/No draft to open in .*compose compile or workspace init/);
});
