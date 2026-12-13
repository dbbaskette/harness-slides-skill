import test from 'node:test';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {initWorkspace,loadWorkspace,saveScene,restoreVersion} from '../scripts/lib/workspace.mjs';
import {startStudio} from '../scripts/lib/studio.mjs';
import {sceneFixture,temporary} from './fixtures.mjs';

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
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/Reload before building/);
  await writeFile(join(root,'versions',w.current.id,'scene.json'),JSON.stringify(w.scene));
  await assert.rejects(restoreVersion({root,id:w.current.id,expectedDigest:second.sceneDigest}),/Saved version changed/);
  assert.equal((await loadWorkspace(root)).versions.length,2);
});

test('phone navigation, selection, failed edits and keyboard save preserve the working slide',{skip:process.env.HARNESS_BROWSER_TESTS!=='1'},async t=>{
  const {root,url}=await fixture(t);
  const {chromium}=await import('playwright'),browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:820}});
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const frame=page.frameLocator('#preview');
  const first=frame.locator('[data-object-id="story_input"]');
  await first.press('Enter');
  const picture=frame.locator('img');
  await picture.evaluate(img=>img.decode());
  assert.equal(await picture.evaluate(img=>img.naturalWidth),32);
  const field=page.locator('#text');
  await page.locator('#text:enabled').waitFor();
  assert.match(await field.inputValue(),/\\`q\\`/);
  await field.fill('My unsaved words');
  await frame.locator('[data-object-id="story_review"]').click();
  await page.getByText(/Save or discard/).waitFor();
  await page.locator('#next').click();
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
  await frame.getByText('A revised second slide').waitFor();
  assert.equal(await page.locator('#count').textContent(),'2 of 2');
  assert.equal(await page.locator('#save').isDisabled(),true);
  assert.equal((await loadWorkspace(root)).versions.length,2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const box=await frame.locator('section.active').boundingBox();
  assert.ok(box.x>=0&&box.x+box.width<=390);
});
