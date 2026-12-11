import test from 'node:test';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {join} from 'node:path';
import {initWorkspace} from '../scripts/lib/workspace.mjs';
import {startStudio} from '../scripts/lib/studio.mjs';
import {sceneFixture,temporary} from './fixtures.mjs';

test('the studio page speaks plainly, is keyboard reachable and its scripts parse',async t=>{
  const dir=await temporary(t),root=join(dir,'workspace');await initWorkspace({root,scene:await sceneFixture(),format:'pptx'});
  const studio=await startStudio({root});t.after(()=>studio.close());
  const page=await(await fetch(studio.url)).text();
  assert.match(page,/<h1>Harness Slides<\/h1>/);assert.match(page,/Draft preview, not the final slides\. Claude checks the real slides before you get them\./);
  assert.match(page,/<p id="selection" aria-live="polite">/);assert.match(page,/:focus-visible\{/);assert.match(page,/@media \(max-width:900px\)/);
  assert.match(page,/Width \(points\)/);assert.match(page,/Height \(points\)/);assert.match(page,/<button id="save" disabled>/);
  assert.match(page,/The studio was stopped\. Ask Claude to open it again\./);
  new Script(page.match(/<script>([\s\S]*)<\/script>/)[1]);
  const preview=await(await fetch(studio.url+'preview')).text(),script=preview.match(/<script>(\(\(\)=>[\s\S]*?)<\/script>/)[1];
  new Script(script);assert.match(script,/tabIndex=0/);assert.match(script,/event\.key==='Enter'\|\|event\.key===' '/);
});
