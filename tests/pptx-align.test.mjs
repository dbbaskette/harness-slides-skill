import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pptxgen from 'pptxgenjs';
import { pptxTool } from '../scripts/lib/presentation-tools.mjs';
import { temporary } from './fixtures.mjs';
import { renderPptxScene } from '../scripts/lib/pptx-render.mjs';

const run=promisify(execFile);
// Three cards that almost line up: the middle one sits 2 pt high and 2 pt tall, and the gaps are 12 and 15 pt.
async function deck(dir,name='deck.pptx'){
  const pptx=new pptxgen();pptx.defineLayout({name:'wide',width:960/72,height:540/72});pptx.layout='wide';
  const slide=pptx.addSlide(),inch=v=>v/72;
  slide.addText('A title for the slide',{x:inch(36),y:inch(36),w:inch(888),h:inch(35),fontSize:32,margin:0});
  [[36,140,250],[298,138,252],[563,140,250]].forEach(([x,y,h],i)=>{
    slide.addShape(pptx.ShapeType.rect,{x:inch(x),y:inch(y),w:inch(250),h:inch(h),fill:{color:'EEEEEE'}});
    slide.addText('Card '+(i+1),{x:inch(x+12),y:inch(y+12),w:inch(200),h:inch(24),fontSize:14,margin:0,valign:'top'});
  });
  // A small badge pair that must not be treated as peers of anything.
  slide.addShape(pptx.ShapeType.ellipse,{x:inch(40),y:inch(420),w:inch(20),h:inch(20),fill:{color:'005C8A'}});
  slide.addShape(pptx.ShapeType.ellipse,{x:inch(80),y:inch(421),w:inch(20),h:inch(20),fill:{color:'005C8A'}});
  const file=join(dir,name);await pptx.writeFile({fileName:file});return file;
}
const boxes=async file=>(await pptxTool('inspect',[file])).slides[0].objects.map(o=>({text:o.text,box:o.box.map(v=>Math.round(v/1270)/10)}));

test('alignment audit reports near-misses without writing, then settles them and keeps content',async t=>{
  const dir=await temporary(t),source=await deck(dir),output=join(dir,'settled.pptx');
  const audit=await pptxTool('align',[source,JSON.stringify({})]);
  assert.equal(audit.applied,false);assert.equal(audit.slides.length,1);
  const kinds=audit.slides[0].fixes.map(f=>f.change);
  assert.ok(kinds.includes('top edge matched to its row'));assert.ok(kinds.includes('height matched to its row'));assert.ok(kinds.includes('spacing along its row made even'));
  const result=await pptxTool('align',[source,JSON.stringify({output})]);
  assert.equal(result.applied,true);assert.deepEqual(result.changedParts,['ppt/slides/slide1.xml']);
  const before=await boxes(source),after=await boxes(output);
  assert.deepEqual(after.map(o=>o.text),before.map(o=>o.text));
  const cards=after.filter(o=>!o.text&&o.box[2]===250);
  assert.deepEqual(cards.map(c=>c.box[1]),[140,140,140]);assert.deepEqual(cards.map(c=>c.box[3]),[250,250,250]);
  assert.deepEqual(cards.map(c=>c.box[0]),[36,299.5,563]);
  // The label drawn inside the moved card moved with it; the badges and the title did not move.
  const label=o=>after.find(x=>x.text===o).box,was=o=>before.find(x=>x.text===o).box;
  assert.deepEqual(label('Card 2'),[was('Card 2')[0]+1.5,was('Card 2')[1]+2,200,24]);
  assert.deepEqual(label('A title for the slide'),was('A title for the slide'));
  assert.deepEqual(after.filter(o=>o.box[2]===20).map(o=>o.box[1]),[420,421]);
  // Settled decks have nothing left to settle, and the source is never overwritten.
  assert.equal((await pptxTool('align',[output,JSON.stringify({})])).fixes,0);
  await assert.rejects(()=>pptxTool('align',[source,JSON.stringify({output:source})]),/in place/);
  await assert.rejects(()=>pptxTool('align',[source,JSON.stringify({output})]),/Output exists/);
});

test('change summary lists what moved on each slide and what did not change',async t=>{
  const dir=await temporary(t),source=await deck(dir),output=join(dir,'settled.pptx'),summary=join(dir,'changes.md');
  await pptxTool('align',[source,JSON.stringify({output})]);
  const result=await pptxTool('changes',[source,output,summary]);
  assert.equal(result.slides.length,1);assert.equal(result.slides[0].number,1);
  assert.equal(result.slides[0].counts.moved,2);assert.equal(result.slides[0].counts.resized,1);
  assert.equal(result.slides[0].counts.reworded,undefined);assert.equal(result.slides[0].counts.restyled,undefined);
  const text=await readFile(summary,'utf8');assert.match(text,/\| 1 \| 2 moved, by up to 2\.0 pt/);assert.match(text,/'Card 2'/);
  const same=await pptxTool('changes',[source,source]);assert.deepEqual(same.slides,[]);assert.deepEqual(same.unchanged,[1]);
});

// A slide written shape by shape, so it can hold what a generated deck does not: attached connectors, turned ones, tables.
const box=(x,y,w,h,tag='a')=>`<${tag}:xfrm><a:off x="${x*12700}" y="${y*12700}"/><a:ext cx="${w*12700}" cy="${h*12700}"/></${tag}:xfrm>`;
const card=(id,x,y,w,h,text='')=>`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Card ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${box(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="DDE8F0"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const table=(id,x,y,w,h,text='Cell')=>`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${box(x,y,w,h,'p')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="${w*12700}"/></a:tblGrid><a:tr h="${h*12700}"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
// A connector from its two end points, as an editor stores it: a box, a direction and a turn.
function connector(id,[x1,y1],[x2,y2],{start,end,turn=0,kind='straightConnector1'}={}){
  const a=turn*Math.PI/180,[dx,dy]=[x2-x1,y2-y1],u=dx*Math.cos(a)+dy*Math.sin(a),v=dy*Math.cos(a)-dx*Math.sin(a),w=Math.abs(u),h=Math.abs(v),e=n=>Math.round(n*12700);
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvCxnSpPr>${start?`<a:stCxn id="${start}" idx="3"/>`:''}${end?`<a:endCxn id="${end}" idx="1"/>`:''}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${turn?` rot="${turn*60000}"`:''}${u<-.01?' flipH="1"':''}${v<-.01?' flipV="1"':''}><a:off x="${e((x1+x2)/2-w/2)}" y="${e((y1+y2)/2-h/2)}"/><a:ext cx="${e(w)}" cy="${e(h)}"/></a:xfrm><a:prstGeom prst="${kind}"><a:avLst/></a:prstGeom><a:ln w="12700"/></p:spPr></p:cxnSp>`;
}
function ends(xml,id){
  const [,attrs,x,y,w,h]=xml.match(new RegExp(`<p:cNvPr id="${id}" name="Line.*?<a:xfrm([^>]*)><a:off x="(-?\\d+)" y="(-?\\d+)"/><a:ext cx="(\\d+)" cy="(\\d+)"`,'s')).map((v,i)=>i>1?Number(v)/12700:v);
  const a=Number(attrs.match(/rot="(-?\d+)"/)?.[1]??0)/60000*Math.PI/180,u=w/2*(/flipH="1"/.test(attrs)?-1:1),v=h/2*(/flipV="1"/.test(attrs)?-1:1),dx=u*Math.cos(a)-v*Math.sin(a),dy=u*Math.sin(a)+v*Math.cos(a),r=n=>Math.round(n*10)/10+0;
  return [[r(x+w/2-dx),r(y+h/2-dy)],[r(x+w/2+dx),r(y+h/2+dy)]];
}
async function written(dir,name,shapes,from){
  const plain=from??await deck(dir,'plain-'+name),file=join(dir,name);
  await run('python3',['-c',`import sys,zipfile,re
with zipfile.ZipFile(sys.argv[1]) as a, zipfile.ZipFile(sys.argv[2],'x') as b:
    for i in a.infolist():
        d=a.read(i)
        if i.filename=='ppt/slides/slide1.xml': d=re.sub(rb'(<p:spTree>.*?</p:grpSpPr>).*(</p:spTree>)',lambda m:m[1]+sys.argv[3].encode()+m[2],d,flags=re.S)
        b.writestr(i.filename,d)`,plain,file,shapes]);return file;
}
const slideXml=async file=>(await run('unzip',['-p',file,'ppt/slides/slide1.xml'])).stdout;
const placed=async file=>Object.fromEntries((await pptxTool('inspect',[file])).slides[0].objects.map(o=>[o.id,o.box?.map(v=>Math.round(v/1270)/10)]));

test('settling a panel carries the table in it, and attached connectors keep their ends on the shapes',async t=>{
  const dir=await temporary(t),output=join(dir,'settled.pptx');
  const file=await written(dir,'joined.pptx',card(2,48,150,200,120,'One')+card(3,320,158,200,120)+card(4,592,150,200,120,'Three')+table(5,330,170,180,60)
    // Level before the move; the second line slopes; the third is a turned elbow; the last is free at one end.
    +connector(6,[248,218],[320,218],{start:2,end:3})+connector(7,[520,218],[592,210],{start:3,end:4})+connector(8,[420,278],[692,270],{start:3,end:4,turn:90,kind:'bentConnector3'})+connector(9,[420,278],[420,360],{start:3})+connector(10,[100,400],[300,420]));
  const before=await slideXml(file);assert.deepEqual(ends(before,8),[[420,278],[692,270]]);
  const result=await pptxTool('align',[file,JSON.stringify({output})]),after=await slideXml(output),now=await placed(output);
  assert.equal(result.fixes,1);assert.equal(result.slides[0].fixes[0].carried,1);
  assert.deepEqual(now[3],[320,150,200,120]);assert.deepEqual(now[5],[330,162,180,60]);
  assert.deepEqual(ends(after,6),[[248,218],[320,210]]);assert.deepEqual(ends(after,7),[[520,210],[592,210]]);
  assert.deepEqual(ends(after,8),[[420,270],[692,270]]);assert.deepEqual(ends(after,9),[[420,270],[420,360]]);assert.deepEqual(ends(after,10),ends(before,10));
  // Nothing but places, sizes and directions changed.
  const still=xml=>xml.replace(/<(a|p):xfrm.*?<\/\1:xfrm>/gs,'');assert.equal(still(after),still(before));
});

test('settling never pushes a shape onto another: cascaded cards stay and go to review',async t=>{
  const dir=await temporary(t);
  const cascade=await written(dir,'cascade.pptx',card(2,200,150,300,180,'Version 1')+card(3,209,159,300,180,'Version 2')+card(4,218,168,300,180,'Version 3'));
  const result=await pptxTool('align',[cascade,JSON.stringify({})]);assert.equal(result.fixes,0);
  assert.ok(result.slides[0].review.some(r=>r.objects.join()==='3,2'&&/'Version 2' was left where it is: .* would cover more of 'Version 1'/.test(r.note)));
  // Lowering the second card to its row would put it on the table below it.
  const tight=await written(dir,'tight.pptx',card(2,48,158,200,120)+card(3,320,150,200,120)+card(4,592,158,200,120)+table(5,320,273,200,60));
  const held=await pptxTool('align',[tight,JSON.stringify({})]);assert.equal(held.fixes,0);assert.match(held.slides[0].review[0].note,/^shape 3 was left where it is: with its top edge matched to its row it would cover table 5\./);
  // Uneven gaps between cards that nearly touch are still evened out: each card makes room for the next.
  const row=await written(dir,'row.pptx',card(2,100,150,200,120)+card(3,301,150,200,120)+card(4,502,150,200,120)+card(5,710,150,200,120));
  assert.deepEqual((await pptxTool('align',[row,JSON.stringify({})])).slides[0].fixes.map(f=>f.change),['spacing along its row made even','spacing along its row made even']);
});

// Edits a package in place of an editor: [part, pattern, replacement], or [part, null, replacement] for all of it.
async function edited(from,to,edits){
  await run('python3',['-c',`import sys,zipfile,re,json
edits=json.loads(sys.argv[3]);left=list(range(len(edits)))
with zipfile.ZipFile(sys.argv[1]) as a, zipfile.ZipFile(sys.argv[2],'x') as b:
    for i in a.infolist():
        d=a.read(i)
        for k,e in enumerate(edits):
            if e[0]!=i.filename: continue
            if e[1] is None: d=e[2].encode();left.remove(k);continue
            d,n=re.subn(e[1].encode(),lambda m:e[2].encode(),d,flags=re.S)
            if n: left.remove(k)
        b.writestr(i.filename,d)
if left: raise SystemExit('edits that changed nothing: '+str([edits[k] for k in left]))`,from,to,JSON.stringify(edits)]);return to;
}

test('the change summary reports everything a reader could see, and never says nothing changed when something did',async t=>{
  const dir=await temporary(t),plain=join(dir,'plain.pptx'),source=join(dir,'source.pptx'),slide='ppt/slides/slide1.xml',rels='ppt/slides/_rels/slide1.xml.rels';
  const png='iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAC0lEQVR4nGNgQAYAAA4AAamRc7EAAAAASUVORK5CYII=';
  await writeFile(join(dir,'pier.png'),Buffer.from(png,'base64'));
  const page=(id,elements)=>({id,title:'Harbour traffic',sources:['brief:test'],notes:'Ask for two berths.',elements});
  await renderPptxScene({version:2,title:'Harbour',mode:'new',canvas:{width:960,height:540},slides:[page('traffic_slide',[{id:'lead_text',type:'text',x:40,y:30,width:500,height:40,text:'See the berth plan'},
    {id:'berth_table',type:'table',x:40,y:100,width:400,height:120,rows:[['Berth','Ships'],['North','12']]},{id:'ship_chart',type:'chart',chartType:'bar',x:480,y:100,width:400,height:300,series:[{name:'Ships',labels:['May','June'],values:[3,4]}],source:'brief:test'},
    {id:'pier_image',type:'image',x:40,y:300,width:100,height:50,src:'pier.png',alt:'A pier'}]),page('second_slide',[{id:'second_text',type:'text',x:40,y:30,width:500,height:40,text:'Second'}])]},plain,{base:dir});
  // A link, a connector and a title that takes its place from the layout.
  await edited(plain,source,[[rels,'</Relationships>','<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/plan" TargetMode="External"/></Relationships>'],
    [slide,'</p:spTree>','<p:sp><p:nvSpPr><p:cNvPr id="70" name="Inherited"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="7"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId90"/></a:rPr><a:t>Placed by the layout</a:t></a:r></a:p></p:txBody></p:sp>'+connector(71,[100,400],[300,420])+'</p:spTree>']]);
  const names=(await run('unzip',['-Z1',source])).stdout,chart=names.match(/ppt\/charts\/chart\d+\.xml/)[0],image=names.match(/ppt\/media\/\S+\.png/)[0],layout=(await run('unzip',['-p',source,rels])).stdout.match(/slideLayouts\/(slideLayout\d+\.xml)/)[1];
  let count=0;const compare=async edits=>pptxTool('changes',[source,await edited(source,join(dir,`after-${++count}.pptx`),edits)]);
  for(const [what,edits,note] of [
    ['table cell',[[slide,'>12<','>14<']],/^1 with changed wording: table \d+\.$/],
    ['chart value',[[chart,'<c:v>4</c:v>','<c:v>400</c:v>']],/^1 with changed chart data: chart \d+\.$/],
    ['notes',[['ppt/notesSlides/notesSlide1.xml','two berths','three berths']],/^Speaker notes changed\.$/],
    ['notes gone',[['ppt/notesSlides/notesSlide1.xml','Ask for two berths\\.','']],/^Speaker notes removed\.$/],
    ['link target',[[rels,'example.com/plan','example.com/other']],/^1 with changed links: 'Placed by the layout'\.$/],
    ['hidden',[[slide,'<p:sld ','<p:sld show="0" ']],/^Now hidden\.$/],
    ['words in an inherited placeholder',[[slide,'Placed by the layout','Placed by hand']],/^1 with changed wording: 'Placed by hand'\.$/],
    ['connector',[[slide,'x="1270000" y="5080000"','x="1397000" y="5080000"']],/^1 moved, by up to 10\.0 pt: connector 71\.$/],
    ['picture',[[image,null,'another picture']],/^1 with a changed picture: picture \d+\.$/],
    ['alt text',[[slide,'A pier','The old pier']],/^1 with changed alt text: picture \d+\.$/],
    ['background',[[slide,'<p:spTree>','<p:bg><p:bgPr><a:solidFill><a:srgbClr val="102030"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>']],/^Background (added|changed)\.$/],
    ['transition',[[slide,'</p:clrMapOvr>','</p:clrMapOvr><p:transition><p:fade/></p:transition>']],/^Transition added\.$/],
    ['animation',[[slide,'</p:clrMapOvr>','</p:clrMapOvr><p:timing><p:tnLst/></p:timing>']],/^Animation added\.$/],
    ['anything else',[[slide,'<a:masterClrMapping ?/>','<a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>']],/^Other details of the slide changed/]]) {
    const result=await compare(edits);assert.equal(result.slides.length,1,what);assert.equal(result.slides[0].notes.length,1,`${what}: ${result.slides[0].notes}`);assert.match(result.slides[0].notes[0],note);assert.deepEqual(result.unchanged,[2]);assert.deepEqual(result.deck,[]);
  }
  // What all slides share is reported for the deck.
  const shared=await compare([['ppt/slideLayouts/'+layout,'<p:cSld name="[^"]*"','<p:cSld name="Renamed"']]);assert.match(shared.deck.join(),/The layouts differ: .*'Renamed'/);
  const props=await compare([['ppt/presProps.xml','<p:presentationPr ','<p:presentationPr loop="1" ']]);
  assert.match(props.deck.join(),/Other parts of the file differ, with no change found on a slide: ppt\/presProps\.xml/);
  // Written by another tool, with its own spelling, the same deck is still the same.
  const respelled=join(dir,'respelled.pptx'),summary=join(dir,'same.md');
  await edited(source,respelled,[[rels,'rId90','rId91'],[slide,'rId90','rId91'],[slide,'<a:rPr lang="en-US">','<a:rPr  dirty="0"  lang="en-US" >'],['docProps/core.xml','<cp:revision>1','<cp:revision>2']]);
  const same=await pptxTool('changes',[source,respelled,summary]);assert.deepEqual([same.slides,same.deck,same.unchanged],[[],[],[1,2]]);
  const text=await readFile(summary,'utf8');assert.match(text,/No differences found/);assert.match(text,/Compared: .*speaker notes, hidden slides/);assert.match(text,/Document properties are not compared/);assert.doesNotMatch(text,/connectors are not compared/);
});
