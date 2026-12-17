import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {temporary} from './fixtures.mjs';
import {startOutlineFile} from '../scripts/lib/outline.mjs';
import {poolSize} from '../scripts/lib/preview-pool.mjs';

const content=n=>({id:`slide_${n}_id`,kind:'content',title:`Claim number ${n}`,understand:'What to take away.',relation:'parallel',rhythm:n%3?'dense':'breathing',points:[{label:'One',text:'First thing'},{label:'Two',text:'Second thing'}],notes:'Say this.',sources:['request']});
const outline=(slides,extra={})=>({version:1,title:'Deck',delivery:'live',direction:{focal:'headingPrimary',neutral:'canvasSecondary'},slides:[{id:'cover_slide',kind:'cover',title:'Welcome'},...slides],...extra});
const start=async(t,value)=>{const dir=await temporary(t),file=join(dir,'outline.json');await writeFile(file,JSON.stringify(value));const made=await startOutlineFile({file,output:join(dir,'build')});return {briefs:await Promise.all(made.briefs.map(b=>readFile(b,'utf8'))),record:await readFile(join(made.output,'presentation-brief.md'),'utf8')};};

test('a brief claims approval only when the outline records it',async t=>{
  for(const approval of [undefined,[]]){
    const {briefs,record}=await start(t,outline([content(1)],approval?{approval}:{}));
    assert.doesNotMatch(briefs[0],/has approved/);assert.match(briefs[0],/No approval is recorded for what the slides say/);assert.match(record,/Approval not recorded/);
  }
  const {briefs,record}=await start(t,outline([content(1)],{approval:['Looks good, build it.']}));
  assert.match(briefs[0],/The user has approved what each slide says/);assert.doesNotMatch(briefs[0],/No approval is recorded/);assert.match(record,/> Looks good, build it\./);assert.doesNotMatch(record,/not recorded/);
});

test('a brief previews through the shared pool, sized for every section, and returns its receipt',async t=>{
  const many=Array.from({length:22},(_,i)=>content(i+1)),split=[...many.slice(0,10),{id:'part_two',kind:'section',title:'Part two'},...many.slice(10)];
  for(const [slides,sections,size] of [[[content(1)],1,4],[many,6,6],[split,6,6]]){
    const {briefs}=await start(t,outline(slides));assert.equal(briefs.length,sections);
    for(const brief of briefs){assert.match(brief,new RegExp(`--pool-size ${size}\\b`));assert.match(brief,/`pool\.receipt`/);assert.doesNotMatch(brief,/preview file of your own|Drive file ID/);}
    assert.equal(poolSize(String(size)),size);
  }
});

test('visual intent travels to both builders independently of slide copy',async t=>{
  const visual='Use a patch timeline to expose handoffs.',slide={...content(1),visual};
  const {briefs,record}=await start(t,outline([slide]));
  for(const text of [briefs[0],record]){
    assert.ok(text.includes(visual));
    assert.match(text,/Creative pass/);
  }
  await assert.rejects(start(t,outline([{...slide,visual:42}])),/visual text/);
});
