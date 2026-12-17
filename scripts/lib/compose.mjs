// Model-authored relative layout, compiled into absolute brand-constrained scene objects.
// The model chooses structure; this module owns arithmetic, fit and brand roles.
import {validateScene,shapeKinds,codeSpans,defaultTheme} from './scene.mjs';
import {brandTheme,validateBrandContract} from './brand-contract.mjs';
import {resolveFont,measureText,unbreakable,alignOf,bullet,bulletHang} from './text-metrics.mjs';

const idPattern=/^[a-zA-Z_][a-zA-Z0-9_-]{4,40}$/;
const fields={
  stack:['direction','gap','align','children','group'],
  grid:['columns','gap','children','group'],
  free:['children','group'],
  ring:['children','hub','group'],
  box:['text','shape','fill','color','textRole','align','children','gap','style','state'],
  text:['text','textRole','color','align','state'],
  image:['src','asset','alt','fit'],
  icon:['icon','asset','color','style'],
  badge:['text','fill'],
  table:['rows','widths'],
  chart:['kind','data','title','units','source'],
  rule:[],
  metric:['value','label'],
  spacer:[],
};
const common=['id','type','weight','at'],gapNames=['none','tight','normal','wide'],aligns=['start','center','end','stretch'];
const round=n=>Math.round(n*100)/100;
const fail=(where,message)=>{throw new Error(`${where}: ${message}`);};
const str=v=>typeof v==='string'&&v.trim()&&v.length<=20000;
// Code spans are drawn in texts, boxes and the slide's furniture; elsewhere the backticks would be drawn as they are.
const ticked=v=>typeof v==='string'&&codeSpans(v).code.length>0,plainHere='write it plainly here; code spans (`name`) are set in texts, boxes, the subtitle, detail, caveat and source';
// Whether two nodes are set side by side (true) or one above the other (false) by the container that holds them both;
// undefined where that container places its children freely.
function axisBetween(canvas,from,to) {
  const trail=id=>{const walk=(n,path)=>{if(!n||typeof n!=='object')return null;if(n.id===id)return path;for(const [i,k] of [...(n.children??[]),...(n.hub?[n.hub]:[])].entries()){const found=walk(k,[...path,{n,i}]);if(found)return found;}return null;};return walk(canvas,[]);};
  const a=trail(from),b=trail(to);if(!a||!b)return undefined;
  let depth=0;while(depth<a.length&&depth<b.length&&a[depth].n===b[depth].n&&a[depth].i===b[depth].i)depth++;
  const x=a[depth],y=b[depth];if(!x||!y||x.n!==y.n)return undefined;
  if(x.n.type==='stack')return x.n.direction==='row';
  if(x.n.type==='box')return false;
  if(x.n.type==='grid'){const row=i=>Math.floor(i/x.n.columns),column=i=>i%x.n.columns;return row(x.i)===row(y.i)?true:column(x.i)===column(y.i)?false:undefined;}
  return undefined;
}
const iconStyles=['solid','outline','plain'],boxStyles=['solid','outline','bar','tint'],chartKinds=['bar','line','pie'],states=['normal','muted','struck','failed'],edgeStyles={solid:undefined,dashed:'dash',dotted:'dot'};
// A metric is shorthand for a number in the metric role over its label, so the number is never left without its context.
const expand=n=>{
  if(!n||typeof n!=='object'||Array.isArray(n))return n;
  if(n.type==='metric'&&typeof n.value==='string'&&n.value.trim()&&typeof n.label==='string'&&n.label.trim()&&typeof n.id==='string'&&Object.keys(n).every(k=>['id','type','weight','at','value','label'].includes(k)))
    return {type:'stack',direction:'column',gap:'tight',...(n.weight!==undefined?{weight:n.weight}:{}),...(n.at!==undefined?{at:n.at}:{}),children:[{type:'text',id:n.id,text:n.value,textRole:'metric'},{type:'text',id:`${n.id}_label`,text:n.label}]};
  return Array.isArray(n.children)?{...n,children:n.children.map(expand)}:n;
};
const expanded=comp=>comp&&Array.isArray(comp.slides)?{...comp,slides:comp.slides.map(s=>s&&typeof s==='object'&&!Array.isArray(s)&&s.canvas?{...s,canvas:expand(s.canvas)}:s)}:comp;
// A brand whose rules forbid lightening a color (fills.tints false) draws a tint card the way it allows: a neutral panel,
// with a strip of the meaning color when the card has one. A tint on the focal node becomes the solid focal shape.
const untinted=(n,focal)=>{
  if(!n||typeof n!=='object'||Array.isArray(n))return n;
  let out=n;
  if(n.type==='box'&&n.style==='tint'){const {style,...rest}=n;const {fill,...plain}=rest;out=n.id===focal||fill===undefined||(n.shape??'rect')!=='rect'?plain:{...rest,style:'bar'};}
  return Array.isArray(out.children)?{...out,children:out.children.map(k=>untinted(k,focal)),...(out.hub?{hub:untinted(out.hub,focal)}:{})}:out.hub?{...out,hub:untinted(out.hub,focal)}:out;
};
const branded=(comp,contract)=>contract?.design?.slides?.fills?.tints===false&&comp&&Array.isArray(comp.slides)?{...comp,slides:comp.slides.map(s=>s&&typeof s==='object'&&!Array.isArray(s)&&s.canvas?{...s,canvas:untinted(s.canvas,s.brief?.focal)}:s)}:comp;
const relations=['order','dependency','hierarchy','membership','contrast','parallel','overlap','quantity','none'],rhythms=['anchor','dense','breathing'];
// How each relation must show up in the structure, and what to tell the author when it does not.
const drawn={
  order:[f=>f.edges>0||f.chevrons>1||f.layers,'Join nodes with edges, use chevrons in sequence or stack the steps in a column'],
  // Labelled cards in reading order also carry a dependency, so a sentence never has to be chopped into nodes to earn an edge.
  dependency:[f=>f.edges>0||f.labelled,'Join the nodes with edges, or lay the parts out as labelled cards in reading order (a card per part, its label in the label role)'],
  hierarchy:[f=>f.edges>0||f.nested||f.layers,'Use edges, nested boxes or stacked layers'],
  membership:[f=>f.members,'Put the members inside a box'],
  contrast:[f=>f.pair,'Place the things compared side by side'],
  parallel:[f=>f.peers,'Place the peers in a grid, a row or a column of like nodes'],
  quantity:[f=>f.metric||f.chart,'Show the number with the metric text role or a chart'],
};
const luminance=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
export const contrastRatio=(a,b)=>{const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+.05)/(lo+.05);};
// One color mixed into another: share 0 is the base, share 1 the color. Used for light surfaces, never for text.
const mix=(hex,base,share)=>'#'+[1,3,5].map(i=>{const b=parseInt(base.slice(i,i+2),16);return Math.round(b+(parseInt(hex.slice(i,i+2),16)-b)*share).toString(16).padStart(2,'0');}).join('').toUpperCase();
// A tint is a light surface of a color: the color mixed into the canvas, so ordinary ink reads on it. A color that is already light is used as it is.
export const tintOf=(hex,canvas='#FFFFFF')=>luminance(hex)>=.6?hex.toUpperCase():mix(hex,canvas,.15);
// The fills a direction that names no meanings may still use: the brand's chart colors first, then its other accents, at most three.
// The focal and the neutral, inks, canvases, status colors, text variants and any color already listed never qualify.
export function supportingRoles(contract,dir) {
  const colors=contract.design.colors,hexOf=role=>colors[role]?.toUpperCase(),taken=new Set([dir?.focal,dir?.neutral].filter(Boolean).map(hexOf)),out=[];
  for(const role of [...(contract.design.slides?.chart?.seriesRoles??[]),...Object.keys(colors).filter(r=>/^accent/.test(r))]) {
    if(out.length===3)break;
    if(!Object.hasOwn(colors,role)||/^(canvas|ink|status)/.test(role)||/Text$/.test(role)||taken.has(hexOf(role)))continue;
    taken.add(hexOf(role));out.push(role);
  }
  return out;
}

export const composeContract=`Composition v1 (AI-owned; describe structure, never coordinates).
{version:1,title,direction?:DIRECTION,slides:[{id,title,sources:[one or more IDs],canvas:NODE,connect?:[EDGE],brief?:BRIEF,subtitle?,caveat?:text|{label,text},source?,notes?:speaker notes,provenance?,intent?,layoutId?} | {id,title,sources,layout:TEMPLATE LAYOUT NAME,subtitle?,detail?,picture?:{src,alt},notes?,provenance?}]}
A slide with layout uses that template layout's own placeholders (cover, section break, closing): its title and up to its number of subtitle lines (subtitle, then detail). It has no canvas; compose layouts lists the names.
sources name what a slide rests on: a document section, a finding, or one ID such as request or author_knowledge when it comes from the brief or general knowledge.
A content slide's furniture is set on the slide, not drawn in the canvas, and takes its height from the canvas: subtitle is one line under the title, in the template's own subtitle line; caveat is a ruled strip at the foot, with an optional one-word label such as Limit or Verify; source is a line beneath it, a citation the audience can follow, such as "Tanzu for Postgres 4.5 documentation". Internal provenance (finding or objective IDs, research notes) goes in provenance, which is never drawn and is added to the speaker notes.
NODE containers: {type:stack,direction:row|column,gap?,align?,children:[NODE]} | {type:grid,columns:1-6,gap?,children:[NODE]} | {type:free,children:[NODE with at:{x,y,width,height} as 0-1 fractions]} | {type:ring,children:[3-8 NODE],hub?:NODE}.
NODE leaves: {type:icon,id,icon:STABLE ICON ID from the brand's icon search,color?,style?:solid|outline|plain} (or asset:ID of a recorded brand icon in place of icon) | {type:box,id,text?|children?,shape?:rect|ellipse|roundRect|diamond|hexagon|chevron|can,style?:solid|tint|bar|outline,fill?,color?,textRole?,align?,gap?,state?} | {type:metric,id,value,label} | {type:badge,id,text,fill?} | {type:rule} | {type:table,id,rows:[[header cells],[cells]...],widths?:[relative]} | {type:chart,id,kind:bar|line|pie,data:{categories,series:[{name,values}]},title?,units?,source?} | {type:text,id,text,textRole?,color?,align?,state?} | {type:image,id,src,alt,fit?} (or asset:ID from assets status in place of src, alt defaulting to the recorded alt) | {type:spacer}.
Any node may set weight (relative share, above 0 up to 10, default 1). A node never goes below the size its content needs; when that overrides a weight you set, compile and preview report it as weight-overridden. An empty box has no minimum.
An icon keeps the library's own colors unless you set color (a brand color role) or style: solid is a light icon on a colored disc, outline a colored icon in a ring, plain a colored icon with no container, drawn a little larger.
box style: solid (the default) fills it. tint is a light surface of its fill (the neutral when it sets none); a brand whose contract sets fills.tints false draws it as a neutral bar card instead, so use bar there. bar is a neutral card with a strip of color down the left edge. outline is a line on whatever is behind it. The line or strip is the focal color on the slide's focal node, the box's fill where it sets one, and secondary ink otherwise; a tint on the focal node gets a focal edge.
state on a box or text: muted is drawn in the neutral panel and secondary ink, and what a box holds is muted with it; struck keeps a box's words readable in secondary ink with a quiet × badge (never a bare outline) and strikes a text through; failed (a box) gets a status-colored dashed edge and an × badge. A struck or failed box is a rect or roundRect, so its badge sits inside it.
Code spans: configuration fields, commands, API and file names go in backticks, such as \`highAvailability\`, and are set in the brand's code font. Lead with plain English the first time: "High availability (\`highAvailability\`) is empty or omitted". Texts, boxes, subtitle, detail, caveat and source take them; titles, edge labels, badges, tables and charts do not. \\\` is a literal backtick; otherwise a pair of backticks on one line is a code span.
metric is a number with its label beneath, in the brand's metric size: {type:metric,id,value:"42%",label:"of teams"}. badge is a small numbered or lettered disc for steps and references. rule is a thin line between the parts of a column or a row.
A card's content sits inside its shape's text area, so a diamond, ellipse or hexagon holds much less than a rectangle of the same size (a diamond about half the width). Containers may set group:true and an id.
gap: none|tight|normal|wide. align: start|center|end|stretch. In a row, stretch (the default) makes every child fill the row's height; start, center or end gives each child the height its content needs. On a text, or a box with text, align sets the text left, centered or right. In a row an icon takes its own width unless you give it a weight. On a box with children, align (start, the default, center or end) places its content vertically; it has no effect when the box holds a box, grid or image, because those fill the spare space. fill/color: a brand color role name. textRole: a brand typography role name.
EDGE: {id,from:NODE id,to:NODE id,label?,arrow?:boolean,color?,route?:straight|elbow|curve,style?:solid|dashed|dotted}. dashed or dotted marks a weaker link, such as asynchronous replication. An edge runs the way the layout does, across a row and down a column. It stays attached to a box of any shape, to a text (sized to its words, so the edge meets them) and to an icon with a disc or a ring; only a plain icon cannot hold an arrow.
A straight edge between nodes that are not level runs at a slant. route elbow turns it into right angles, which reads better for a fan-out or a tree; route curve bends it. ring places its children around a circle in order, the first at the top, going clockwise; an elbow or curve edge between two of them turns once around the outside, which draws a cycle. Use hub for what sits at the center.
A labelled edge needs room: on a straight edge its label must fit the gap between the two nodes, so put a spacer between them; on a slanted edge it is placed beside the line, clear of every node.
Text may sit over an image only inside a filled box: put the image, then the box, in a free container. Bare text or an outlined box over a picture is refused; there is no see-through scrim. A template layout with a picture slot takes picture:{src,alt} or picture:{asset}, cropped to fill the slot.
table is a native, editable table in the brand's table style: the first row is the header, and each row is as tall as its tallest cell.
chart is a native chart whose data stays editable: categories are 2–24 short labels (2–8 for a pie), and each series gives one plain number per category. A bar or line chart takes 1–6 series; a pie takes one, of values zero or more. Series, or a pie's slices, take the brand's chart colors in order, so there are never more of them than the brand has colors. title sits in the chart, units titles the value axis (not on a pie), and source is a caption beneath it; without one the chart cites the slide's source.
DIRECTION, decided once for the deck: {focal:color role that means "look here",neutral:panel color role,meanings?:{color role:what it stands for in this deck},motif?:text}.
With a direction, fills come only from the neutral, the meanings and white; boxes default to the neutral. A direction with no meanings may also fill with up to three supporting colors derived from the brand (compose contract --brand lists them). Text, icon and edge colors may be any role except the focal.
BRIEF, per content slide: {relation:order|dependency|hierarchy|membership|contrast|parallel|overlap|quantity|none,focal?:NODE id,rhythm?:anchor|dense|breathing}; a cover, section or closing slide's brief takes only rhythm. compile refuses a relation that is not drawn.
The focal node is a box or text and needs a direction; the compiler gives it the focal color (a box the focal fill), so leave its own fill and color unset, and no other node, text or edge may use it. Text inside a filled box is given a readable color unless you set one.
Generated IDs are reserved: <box with style bar>_bar and _text, <failed or struck box>_state, _text and _group, <metric>_label, <chart with source>_source, <slide>_rule1 and up, <slide>_title, <slide>_subtitle, <slide>_detail, <slide>_caveat, <slide>_caveat_label, <slide>_caveat_rule, <slide>_source, <box with children>_group, <labelled edge>_label.
IDs match [a-zA-Z_][a-zA-Z0-9_-]{4,40} and are unique across the deck. Nest at most 8 levels.
Text is measured with the brand font and never shrunk. Content that cannot fit at its role's size fails with the shortfall. Words drawn over other words, and a word (split at spaces and hyphens) wider than its line, are refused; without the brand font they are warnings.`;

export function validateComposition(comp,contract,{collect}={}) {
  validateBrandContract(contract,{medium:'slides'});comp=branded(expanded(comp),contract);
  const d=contract.design,roles=d.slides.typography,colors=d.colors;
  if(comp?.version!==1)throw new Error('Use composition version 1 (run compose contract)');
  if(Object.keys(comp).some(k=>!['version','title','slides','direction'].includes(k)))throw new Error('Unsupported composition field');
  const dir=comp.direction;
  if(dir!==undefined) {
    if(!dir||typeof dir!=='object'||Array.isArray(dir))throw new Error('direction must be an object');
    {const odd=Object.keys(dir).filter(k=>!['focal','neutral','meanings','motif'].includes(k));if(odd.length)throw new Error(`unsupported direction field ${odd.join(', ')}`);}
    if(dir.focal===undefined||dir.neutral===undefined)throw new Error('direction needs focal and neutral color roles');
    for(const key of ['focal','neutral'])if(!Object.hasOwn(colors,dir[key]))throw new Error(`direction.${key} must be a brand color role: ${Object.keys(colors).join(', ')}`);
    if(dir.focal===dir.neutral)throw new Error('direction.focal and direction.neutral must differ');
    if(dir.meanings!==undefined&&(!dir.meanings||typeof dir.meanings!=='object'||Array.isArray(dir.meanings)))throw new Error('direction.meanings maps color roles to what they stand for');
    for(const [role,meaning] of Object.entries(dir.meanings??{})) {
      if(!Object.hasOwn(colors,role))throw new Error(`direction.meanings uses ${role}, which is not a brand color role`);
      if(role===dir.focal)throw new Error('the focal color cannot also carry a meaning');
      if(!str(meaning))throw new Error(`direction.meanings: say what ${role} means`);
      if(colors[role].toUpperCase()===colors[dir.focal].toUpperCase())throw new Error(`direction.meanings.${role} is the same color as the focal; choose a different one`);
    }
    if(colors[dir.neutral].toUpperCase()===colors[dir.focal].toUpperCase())throw new Error('direction.neutral is the same color as the focal; choose a different one');
    if(dir.motif!==undefined&&!str(dir.motif))throw new Error('direction.motif describes one recurring device, or is omitted');
  }
  // A direction that gives no color a meaning still gets a few supporting colors from the brand, so cards need not all be grey.
  const supporting=dir&&!Object.keys(dir.meanings??{}).length?supportingRoles(contract,dir):[];
  const allowedFills=dir?[...new Set([dir.neutral,...Object.keys(dir.meanings??{}),...supporting,...(Object.hasOwn(colors,'canvasPrimary')?['canvasPrimary']:[])])]:null;
  if(!str(comp.title))throw new Error('Provide a deck title');
  if(!Array.isArray(comp.slides)||!comp.slides.length||comp.slides.length>100)throw new Error('Provide 1–100 slides');
  const ids=new Set(),claim=(id,where)=>{if(ids.has(id))fail(where,`invalid or repeated ID: ${id} is already used in this deck`);if(!idPattern.test(id??''))fail(where,`invalid or repeated ID: ${id} must be 5 to 41 letters, digits, _ or -, starting with a letter or _`);ids.add(id);};
  const summary=[],invalid=[],bad=new Set();
  for(const s of comp.slides) try {
    // Every problem on a slide is gathered, so one compile shows all of them.
    const found=[],attempt=check=>{try{check();}catch(error){found.push(error.message);}};
    if(!s||typeof s!=='object'||Array.isArray(s))throw new Error('each slide must be an object');
    {const odd=Object.keys(s).filter(k=>!['id','title','sources','canvas','connect','notes','intent','layoutId','layout','subtitle','detail','picture','brief','caveat','source','provenance'].includes(k));if(odd.length)fail(s.id,`unsupported slide field ${odd.join(', ')}`);}
    if(s.picture!==undefined&&s.layout===undefined)fail(s.id,'picture fills a template layout\'s picture slot; on a content slide use an image node in the canvas');
    claim(s.id,'slide');claim(`${s.id}_title`,s.id);
    attempt(()=>{if(!str(s.title))fail(s.id,'provide a slide title');if(ticked(s.title))fail(s.id,'a title is a plain-English claim: name the setting in words, and show the field, command or file name as a code span in the slide body');});
    attempt(()=>{if(!Array.isArray(s.sources)||!s.sources.length||s.sources.some(x=>!str(x)))fail(s.id,'provide source references: one or more IDs naming what the slide rests on, such as request or author_knowledge');});
    attempt(()=>{if(s.provenance!==undefined&&!str(s.provenance))fail(s.id,'provide provenance text or omit it; it goes into the speaker notes and is never drawn');});
    const local=new Set(),fills=new Set(),leaves=new Set(),facts={edges:0,chevrons:0,members:false,pair:false,peers:false,nested:false,layers:false,metric:false,chart:false,labelled:false},brief=s.brief,focalId=brief?.focal;let nodes=0,rules=0;
    // A chart is checked from its kind and shape down to its numbers; the first problem found is the one reported for it.
    const checkChart=(n,where)=>{
      const label=v=>typeof v==='string'&&v.trim()&&v.length<=60,pie=n.kind==='pie';
      if(!chartKinds.includes(n.kind))fail(where,'kind is bar, line or pie');
      for(const key of ['title','units','source'])if(n[key]!==undefined&&!str(n[key]))fail(where,`provide chart ${key} text or omit it`);
      if([n.title,n.units,n.source,...(Array.isArray(n.data?.categories)?n.data.categories:[]),...(Array.isArray(n.data?.series)?n.data.series.map(x=>x?.name):[])].some(ticked))fail(where,`a chart has no code span; ${plainHere}`);
      if(pie&&n.units!==undefined)fail(where,'a pie shows shares; put the units in its title');
      const data=n.data;
      if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!['categories','series'].includes(k)))fail(where,'data is {categories,series}: the category labels, and one or more {name,values} series');
      const cats=data.categories,most=pie?8:24,series=data.series;
      if(!Array.isArray(cats)||cats.length<2||cats.length>most||cats.some(c=>!label(c)))fail(where,`a ${n.kind} chart has 2–${most} categories, each a short label`);
      if(new Set(cats.map(c=>c.trim())).size!==cats.length)fail(where,'categories must differ');
      if(!Array.isArray(series)||!series.length||series.length>6)fail(where,'a chart has 1–6 series');
      if(series.some(x=>!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['name','values'].includes(k))||!label(x.name)||!Array.isArray(x.values)))fail(where,'each series is {name,values}: a short name and one number per category');
      if(new Set(series.map(x=>x.name.trim())).size!==series.length)fail(where,'series names must differ');
      for(const x of series) {
        if(x.values.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>=1e15))fail(where,`series ${x.name}: values are plain numbers such as 12.5, not text, and below 1e15`);
        if(x.values.length!==cats.length)fail(where,`series ${x.name} has ${x.values.length} values for ${cats.length} categories; give one number per category`);
      }
      if(pie&&series.length!==1)fail(where,'a pie has one series; use a bar chart to compare several');
      if(pie&&(series[0].values.some(v=>v<0)||!series[0].values.some(v=>v>0)))fail(where,"a pie's values are zero or more, with a total above zero");
      // Each series, or each slice, takes its own brand chart color. Colors are never repeated or tinted to stretch the palette.
      const palette=d.slides.chart.seriesRoles,wanted=pie?cats.length:series.length;
      if(wanted>palette.length)fail(where,`the brand has ${palette.length} chart colors (${palette.join(', ')}), so a ${pie?`pie holds at most ${palette.length} slices`:`${n.kind} chart holds at most ${palette.length} series`}; combine the smallest into one, or split the chart`);
      if(n.source!==undefined)claim(`${n.id}_source`,where);
      facts.chart=true;
    };
    const inspect=(n,depth,inFree)=>{
      const where=`${s.id}/${n?.id??n?.type}`;
      if(!n||typeof n!=='object'||!fields[n.type])fail(where,'unknown node type');
      if(depth>8)fail(where,'nest at most 8 levels');
      {const odd=Object.keys(n).filter(k=>!common.includes(k)&&!fields[n.type].includes(k));if(odd.length)fail(where,`unsupported node field ${odd.join(', ')} on a ${n.type}; never silently drop content`);}
      if(++nodes>80)fail(s.id,'use at most 80 nodes per slide');
      const needsId=['box','text','image','icon','badge','table','chart'].includes(n.type)||n.group;
      if(n.type==='metric')fail(where,'a metric needs an id, a value and a label, and nothing else');
      if(n.type==='rule'&&n.id===undefined)claim(`${s.id}_rule${++rules}`,where);
      if(n.type==='table') {
        const r=n.rows;
        if(!Array.isArray(r)||r.length<2||r.length>12||!Array.isArray(r[0])||r[0].length<2||r[0].length>6||r.some(row=>!Array.isArray(row)||row.length!==r[0].length||row.some(c=>typeof c!=='string')))fail(where,'a table has 2–12 rows of 2–6 text cells each, the first row being the header');
        if(r.flat().some(ticked))fail(where,`a table cell has no code span; ${plainHere}`);
        if(n.widths!==undefined&&(!Array.isArray(n.widths)||n.widths.length!==r[0].length||n.widths.some(w=>!Number.isFinite(w)||w<=0||w>10)))fail(where,'widths gives one relative width per column');
      }
      if(n.type==='ring') {
        if(!Array.isArray(n.children)||n.children.length<3||n.children.length>8)fail(where,'a ring places 3–8 children around a circle');
        if(n.hub!==undefined&&(!n.hub||typeof n.hub!=='object'||Array.isArray(n.hub)))fail(where,'hub is the one node at the center of the ring');
      }
      if(n.type==='badge') {
        if(!str(n.text)||n.text.trim().length>3)fail(where,'a badge holds one to three characters');
        if(ticked(n.text))fail(where,`a badge has no code span; ${plainHere}`);
        if(dir&&n.fill!==undefined&&(n.fill===dir.focal||!allowedFills.includes(n.fill)))fail(where,`fill ${n.fill} is not in the deck direction (${allowedFills.join(', ')})`);
      }
      if(needsId||n.id!==undefined){claim(n.id,where);local.add(n.id);}
      if(n.state!==undefined) {
        if(!states.includes(n.state))fail(where,'state is normal, muted, struck or failed');
        if(n.state==='failed'&&n.type!=='box')fail(where,'failed marks a box; put the words in a box, or use struck');
        // The × badge sits in a rectangle's corner; on another shape it would fall outside the outline or over the words.
        if(n.type==='box'&&['failed','struck'].includes(n.state)&&!['rect','roundRect'].includes(n.shape??'rect'))fail(where,`a struck or failed box is a rectangle or roundRect, so its × badge sits inside it; remove shape ${n.shape}, or mute it instead`);
        if(n.id===focalId&&n.state!=='normal')fail(where,'the focal node is the point of the slide; it cannot be muted, struck or failed');
        // A failed or struck box carries an × badge, grouped with it.
        if(n.type==='box'&&['failed','struck'].includes(n.state)){claim(`${n.id}_state`,where);if(n.children===undefined&&n.style!=='bar'){claim(`${n.id}_group`,where);claim(`${n.id}_text`,where);}}
      }
      if(n.type==='chart')checkChart(n,where);
      if(n.group!==undefined&&typeof n.group!=='boolean')fail(where,'group must be boolean');
      if(n.weight!==undefined&&(!Number.isFinite(n.weight)||n.weight<=0||n.weight>10))fail(where,'weight must be above 0 and at most 10; weights are relative shares, so 9.5 and 0.5 give 95% and 5%');
      if(inFree){const a=n.at;if(!a||['x','y','width','height'].some(k=>!Number.isFinite(a[k])||a[k]<0||a[k]>1)||a.width<=0||a.height<=0||a.x+a.width>1.0001||a.y+a.height>1.0001)fail(where,'free children need at:{x,y,width,height} within 0–1');}
      else if(n.at!==undefined)fail(where,'at is only valid inside a free container');
      if(n.gap!==undefined&&!gapNames.includes(n.gap))fail(where,`gap must be one of ${gapNames.join('|')}`);
      if(n.align!==undefined&&!aligns.includes(n.align))fail(where,`align must be one of ${aligns.join('|')}`);
      for(const key of ['fill','color'])if(n[key]!==undefined&&!Object.hasOwn(colors,n[key]))fail(where,`${key} must be a brand color role: ${Object.keys(colors).join(', ')}`);
      if(dir&&n.color!==undefined){if(n.id===focalId&&n.type==='text')fail(where,'the focal node takes the focal color; remove its color');if(n.color===dir.focal)fail(where,`only the focal node may use the focal color${focalId?'':'; name it in brief.focal'}`);}
      if(n.textRole!==undefined&&(!Object.hasOwn(roles,n.textRole)||n.textRole==='code'))fail(where,`textRole must be one of ${Object.keys(roles).filter(r=>r!=='code').join(', ')}${n.textRole==='code'?'; code is set inline: put the name in backticks, such as `highAvailability`':''}`);
      if(n.type==='stack'&&!['row','column'].includes(n.direction))fail(where,'stack needs direction row|column');
      if(n.type==='grid'&&(!Number.isInteger(n.columns)||n.columns<1||n.columns>6))fail(where,'grid needs 1–6 columns');
      if(n.type==='text'&&!str(n.text))fail(where,'provide text');
      if(n.type==='box') {
        if(n.text!==undefined&&n.children!==undefined)fail(where,'a box holds text or children, not both');
        if(n.text!==undefined&&!str(n.text))fail(where,'provide box text');
        if(!Object.hasOwn(shapeKinds,n.shape??'rect'))fail(where,`shape must be one of ${Object.keys(shapeKinds).join('|')}`);
        if(n.style!==undefined&&!boxStyles.includes(n.style))fail(where,`style must be one of ${boxStyles.join('|')}`);
        if(n.style==='bar'){if((n.shape??'rect')!=='rect')fail(where,'a bar card is a rectangle; remove its shape');claim(`${n.id}_bar`,where);if(n.children===undefined){claim(`${n.id}_group`,where);claim(`${n.id}_text`,where);}}
        if(n.children!==undefined){if(n.align==='stretch')fail(where,'a box with children aligns its content start|center|end');claim(`${n.id}_group`,where);}
        if(n.shape==='chevron')facts.chevrons++;
        // A heading and a body are a card, not a group: membership needs two drawn members, or three or more parts.
        if(n.children!==undefined&&Array.isArray(n.children)){const inside=JSON.stringify(n.children),parts=(inside.match(/"type":"(box|text|icon|image)"/g)??[]).length,solid=(inside.match(/"type":"(box|icon|image)"/g)??[]).length;if(solid>1||parts>2)facts.members=true;if(inside.includes('"type":"box"'))facts.nested=true;}
        if(n.textRole==='metric'&&n.text!==undefined)facts.metric=true;
        // The focal node takes the focal color; every other fill must come from the deck direction.
        if(dir) {
          if(n.id===focalId){if(n.fill!==undefined)fail(where,'the focal node takes the focal color; remove its fill');}
          else if(n.fill===dir.focal)fail(where,`only the focal node may use the focal color${focalId?'':'; name it in brief.focal'}`);
          else if(n.fill!==undefined&&!allowedFills.includes(n.fill))fail(where,`fill ${n.fill} is not in the deck direction (${allowedFills.join(', ')})`);
        }
        fills.add(dir&&n.id===focalId?dir.focal:n.fill??dir?.neutral??'canvasSecondary');
      }
      if(['box','text'].includes(n.type))leaves.add(n.id);
      if(n.type==='text'&&n.textRole==='metric')facts.metric=true;
      // Two or more cards, each headed by a label, read in order: the parts are named where they sit.
      if(['stack','grid'].includes(n.type)&&Array.isArray(n.children)&&n.children.filter(k=>k?.type==='box'&&Array.isArray(k.children)&&k.children.some(c=>c?.type==='text'&&c.textRole==='label')).length>1)facts.labelled=true;
      // Two or more comparable siblings: side by side they are a pair, in a single column they are layers.
      if(['stack','grid','free','ring'].includes(n.type)&&Array.isArray(n.children)&&n.children.filter(k=>['box','text','stack','grid'].includes(k?.type)).length>1){const column=n.type==='stack'&&n.direction==='column'||n.type==='grid'&&n.columns===1;if(n.children.filter(k=>['box','stack','grid'].includes(k?.type)).length>1)facts.peers=true;if(column){if(n.children.filter(k=>k?.type==='box').length>1)facts.layers=true;}else facts.pair=true;}
      if(n.type==='icon'&&n.asset!==undefined){if(n.icon!==undefined)fail(where,'icon takes icon or asset, not both');fail(where,`icon asset ${n.asset} resolves through the project's asset manifest; compile it with compose compile --asset-project DIR`);}
      if(n.type==='icon'&&(!str(n.icon)||n.icon.length>80||!/^[\w.-]+$/.test(n.icon)))fail(where,'icon needs a stable icon ID from the brand icon search');
      if(n.type==='icon'&&n.style!==undefined&&!iconStyles.includes(n.style))fail(where,`style must be one of ${iconStyles.join('|')}`);
      if(n.type==='image'){if(n.asset!==undefined&&n.src!==undefined)fail(where,'image takes src or asset, not both');if(n.asset!==undefined)fail(where,`image asset ${n.asset} resolves through the project's asset manifest; compile it with compose compile --asset-project DIR`);if(!str(n.src)||!str(n.alt))fail(where,'image needs src and alt');if(!['contain','cover'].includes(n.fit??'contain'))fail(where,'fit must be contain|cover');}
      const kids=n.children;
      if(['stack','grid','free','ring'].includes(n.type)||kids!==undefined) {
        if(!Array.isArray(kids)||!kids.length||kids.length>12)fail(where,'provide 1–12 children');
      }
    };
    // One bad node does not hide the others: each is checked on its own and its children are still visited.
    const walk=(n,depth,inFree)=>{
      attempt(()=>inspect(n,depth,inFree));
      if(n&&typeof n==='object'&&Array.isArray(n.children)&&depth<=8)for(const k of n.children.slice(0,12))walk(k,depth+1,n.type==='free');
      if(n&&typeof n==='object'&&n.type==='ring'&&n.hub&&typeof n.hub==='object'&&depth<=8)walk(n.hub,depth+1,false);
    };
    if(s.layout!==undefined) {
      // A template layout slide (cover, section break, closing) fills that layout's placeholders and draws nothing else.
      if(!str(s.layout)||s.layout.length>80)fail(s.id,'layout must be a template layout name');
      if(s.canvas!==undefined||s.connect!==undefined||s.caveat!==undefined||s.source!==undefined)fail(s.id,'a slide with a template layout has no canvas, edges, caveat or source; put content on a standard slide');
      for(const key of ['subtitle','detail'])if(s[key]!==undefined){if(!str(s[key]))fail(s.id,`provide ${key} text or omit it`);claim(`${s.id}_${key}`,s.id);}
      if(s.detail!==undefined&&s.subtitle===undefined)fail(s.id,'detail needs a subtitle before it');
      if(s.picture!==undefined){if(s.picture?.asset!==undefined&&s.picture.src===undefined)fail(s.id,`picture asset ${s.picture.asset} resolves through the project's asset manifest; compile it with compose compile --asset-project DIR`);if(!s.picture||typeof s.picture!=='object'||Array.isArray(s.picture)||!str(s.picture.src)||!str(s.picture.alt)||Object.keys(s.picture).some(k=>!['src','alt'].includes(k)))fail(s.id,'picture is {src,alt}: the image for the layout\'s picture slot and what it shows');claim(`${s.id}_picture`,s.id);}
      if(brief!==undefined&&(!brief||typeof brief!=='object'||Object.keys(brief).some(k=>k!=='rhythm')||!rhythms.includes(brief.rhythm)))fail(s.id,'a template layout slide takes only brief.rhythm (anchor|dense|breathing)');
      summary.push({id:s.id,nodes:0,fills:[],edges:0,layout:s.layout});continue;
    }
    // A content slide's furniture: a subtitle line under the title, a caveat strip and a source line at the foot.
    attempt(()=>{if(s.detail!==undefined)fail(s.id,'detail belongs to a slide with a template layout');});
    attempt(()=>{if(s.subtitle!==undefined){if(!str(s.subtitle))fail(s.id,'provide subtitle text or omit it');claim(`${s.id}_subtitle`,s.id);}});
    attempt(()=>{if(s.source!==undefined){if(!str(s.source))fail(s.id,'provide source text or omit it');claim(`${s.id}_source`,s.id);}});
    attempt(()=>{if(s.caveat!==undefined){
      const c=s.caveat,plain=typeof c==='string';
      if(plain?!str(c):!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).some(k=>!['label','text'].includes(k))||!str(c.text)||c.label!==undefined&&(!str(c.label)||c.label.length>24))fail(s.id,'caveat is a line of text, or {label,text} with a label of a word or two');
      if(!plain&&ticked(c.label))fail(s.id,`a caveat label has no code span; ${plainHere}`);
      claim(`${s.id}_caveat`,s.id);claim(`${s.id}_caveat_rule`,s.id);if(!plain&&c.label!==undefined)claim(`${s.id}_caveat_label`,s.id);
    }});
    attempt(()=>{if(brief!==undefined) {
      if(!brief||typeof brief!=='object'||Array.isArray(brief)||Object.keys(brief).some(k=>!['relation','focal','rhythm'].includes(k)))fail(s.id,'brief takes relation, focal and rhythm');
      if(!relations.includes(brief.relation))fail(s.id,`brief.relation must be one of ${relations.join('|')}`);
      if(brief.rhythm!==undefined&&!rhythms.includes(brief.rhythm))fail(s.id,`brief.rhythm must be one of ${rhythms.join('|')}`);
      if(brief.focal!==undefined&&!dir)fail(s.id,'brief.focal needs a deck direction that names the focal color');
    }});
    const before=found.length;walk(s.canvas,1,false);
    facts.edges=Array.isArray(s.connect)?s.connect.length:0;
    // These two read the whole structure, so they only mean something once every node in it is sound.
    if(found.length===before) {
      attempt(()=>{if(focalId!==undefined&&!leaves.has(focalId))fail(s.id,`brief.focal names ${focalId}, which is not a box or text on this slide`);});
      attempt(()=>{if(brief&&drawn[brief.relation]&&!drawn[brief.relation][0](facts))fail(s.id,`relation "${brief.relation}" is not drawn. ${drawn[brief.relation][1]}, or set the relation to "none" if the words are enough`);});
    }
    if(s.connect!==undefined&&(!Array.isArray(s.connect)||s.connect.length>40))fail(s.id,'connect must be a list of at most 40 edges');
    for(const c of s.connect??[])attempt(()=>{
      if(!c||typeof c!=='object')fail(s.id,'each edge must be an object');
      {const odd=Object.keys(c).filter(k=>!['id','from','to','label','arrow','color','route','style'].includes(k));if(odd.length)fail(s.id,`unsupported edge field ${odd.join(', ')}`);}
      if(c.style!==undefined&&!Object.hasOwn(edgeStyles,c.style))fail(`${s.id}/${c.id}`,'edge style is solid, dashed or dotted');
      if(c.route!==undefined&&!['straight','elbow','curve'].includes(c.route))fail(`${s.id}/${c.id}`,'route is straight, elbow or curve');
      claim(c.id,`${s.id}/edge`);
      if(!local.has(c.from)||!local.has(c.to)||c.from===c.to)fail(`${s.id}/${c.id}`,'edges connect two distinct nodes on this slide');
      if(c.label!==undefined){if(!str(c.label))fail(`${s.id}/${c.id}`,'provide an edge label or omit it');if(ticked(c.label))fail(`${s.id}/${c.id}`,`an edge label has no code span; ${plainHere}`);claim(`${c.id}_label`,`${s.id}/${c.id}`);}
      if(c.color!==undefined&&!Object.hasOwn(colors,c.color))fail(`${s.id}/${c.id}`,'edge color must be a brand color role');
      if(dir&&c.color===dir.focal)fail(`${s.id}/${c.id}`,'an edge cannot use the focal color; it belongs to the focal node');
      if(c.arrow!==undefined&&typeof c.arrow!=='boolean')fail(`${s.id}/${c.id}`,'arrow must be boolean');
    });
    if(found.length){invalid.push(...found);bad.add(s.id);continue;}
    summary.push({id:s.id,nodes,fills:[...fills],edges:(s.connect??[]).length});
  } catch(error){invalid.push(error.message);if(s&&typeof s==='object')bad.add(s.id);}
  // A caller that goes on to check fit collects these and reports everything together.
  if(collect){collect.push(...invalid);return {slides:summary,bad,supporting};}
  if(invalid.length)throw new Error(invalid.length===1?invalid[0]:`${invalid.length} problems to fix:\n${invalid.join('\n')}`);
  return {slides:summary,...(supporting.length?{supporting}:{})};
}

// The monospace family a brand sets inline code in: its code type role, or the fallback every target editor has.
export const codeFamily=contract=>{const r=contract?.design?.slides?.typography?.code;return r?.fontFamily??defaultTheme.codeFont;};
async function measurer(contract,options) {
  const family=contract.design.fontFamily,fonts={},codeFonts={};
  if(options!==undefined&&(!options||typeof options!=='object'||Array.isArray(options)||Object.entries(options).some(([k,v])=>!['regular','bold','code','codeBold'].includes(k)||!v?.path||Object.keys(v).some(f=>!['path','sha256'].includes(f)))))throw new Error('Fonts use regular, bold, code and codeBold {path,sha256?} records');
  for(const bold of [false,true]){const spec=options?.[bold?'bold':'regular'];fonts[bold]=(await resolveFont(family,{bold,file:spec?.path,expectedHash:spec?.sha256})).font;}
  // The code font is looked up only when some text has a code span; without it, code is estimated as monospace.
  let looked=false;const code=async()=>{if(!looked){looked=true;for(const bold of [false,true]){const spec=options?.[bold?'codeBold':'code'];codeFonts[bold]=(await resolveFont(codeFamily(contract),{bold,file:spec?.path,expectedHash:spec?.sha256})).font;}}};
  const exact=Boolean(fonts.false&&fonts.true);
  // Text is author text, with code spans in backticks, or {text,code} as a scene element holds it.
  const parse=value=>typeof value==='string'?codeSpans(value):{text:value.text,code:value.code??[]};
  const units=({text,code})=>{const out=[];let i=0;for(const c of text){out.push(c==='\n'?null:code.some(([a,b])=>i>=a&&i<b)?.6:/[MW@%]/.test(c)?.85:/[il., ']/.test(c)?.27:/[\u1100-\u11FF\u2E80-\uA4CF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFF60]/.test(c)?1:.53);i+=c.length;}return out;};
  // Each line of the text as [its units, the hanging indent it takes when it starts with a bullet]. The bullet itself is not a word.
  const hung=(words,size)=>{const raw=words.text.split('\n'),lines=[[]];for(const u of units(words))u===null?lines.push([]):lines.at(-1).push(u);return lines.map((line,i)=>bullet.test(raw[i])?[line.slice(2),bulletHang(size)]:[line,0]);};
  const height=(value,style,width)=>{
    const words=parse(value),font=fonts[style.bold];
    if(font)return measureText(words.text,{font,fontSize:style.size,width,height:1e6,code:words.code,codeFont:codeFonts[style.bold],bullets:true,lineMultiple:style.lineMultiple}).requiredHeight;
    const available=Math.max(1,width-7.2);
    return hung(words,style.size).reduce((n,[line,hang])=>n+Math.max(1,Math.ceil(line.reduce((w,u)=>w+u,0)*style.size/Math.max(1,available-hang))),0)*style.size*(style.lineMultiple??1.25)+7.2;
  };
  // Natural single-line width including the text insets, for labels that must fit a gap.
  const width=(value,style)=>{
    const words=parse(value),font=fonts[style.bold];
    if(font)return measureText(words.text,{font,fontSize:style.size,width:1e6,height:1e6,code:words.code,codeFont:codeFonts[style.bold],bullets:true}).maxWidth+7.2;
    return hung(words,style.size).reduce((w,[line,hang])=>w+line.reduce((sum,u)=>sum+u,0)*style.size+hang,0)+7.2;
  };
  // The word that needs the most width, with that width and any hanging indent it stands behind. A word in a code span is measured in the code font.
  const widest=(value,style)=>{
    const all=parse(value);let at=0;
    return all.text.split('\n').flatMap(line=>{const hang=bullet.test(line)?bulletHang(style.size):0,from=at;at+=line.length+1;
      return unbreakable(line).filter(([a])=>!hang||a>0).map(([x,y])=>{const a=from+x,b=from+y,word=all.text.slice(a,b),code=all.code.filter(([x,y])=>y>a&&x<b).map(([x,y])=>[Math.max(x,a)-a,Math.min(y,b)-a]);return {word,width:width({text:word,code},style)+hang};});
    }).sort((a,b)=>b.width-a.width)[0];
  };
  return {height,width,widest,exact,code,codeExact:()=>Boolean(codeFonts.false&&codeFonts.true)};
}

// Words that go into a template's own placeholders, measured at the size and in the style the template gives them.
// Each item is {slide,object,label,text,box}; box is a placeholder as pptx-native.py describes it. A finding, never a refusal:
// the template's font may differ from the contract's, and some templates let a title run over open space.
export async function placeholderFit(contract,items,{fonts}={}) {
  const measure=await measurer(contract,fonts),out=[];
  if(items.some(i=>i.text.includes('`')))await measure.code();
  for(const {slide,object,label,text,box} of items) {
    const style={size:box.size,bold:box.bold,lineMultiple:box.lineMultiple},said=box.caps?text.toUpperCase():text;
    const width=box.width-box.left-box.right+7.2,height=box.height-box.top-box.bottom+7.2;
    const word=measure.widest(said,style),needs=measure.height(said,style,width),about=measure.exact?'':' By estimate, because the brand font was unavailable.';
    const room=`${round(box.width)} by ${round(box.height)}pt at ${box.size}pt`;
    if(word&&word.width>width+.5)out.push({slide,object,code:'measured-text-overflow',detail:`The word "${word.word}" in the ${label} is wider than the template's placeholder (${room}), so it breaks mid-word. Shorten it or choose another layout.${about}`});
    else if(needs>height+.5)out.push({slide,object,code:'measured-text-overflow',detail:`The ${label} needs ${round(needs-7.2)}pt of height but the template's placeholder (${room}) leaves ${round(height-7.2)}pt. Shorten it or choose another layout, and look at the render.${about}`});
  }
  return out;
}

// The brand's own numbers, so fit can be planned instead of found by failed compiles.
export const relationNames=relations,rhythmNames=rhythms;
// How many lines each title runs to at the brand's title size, and how many the title box holds.
export async function titleLines(contract,titles,{fonts}={}) {
  validateBrandContract(contract,{medium:'slides'});
  const measure=await measurer(contract,fonts),sl=contract.design.slides,t=sl.typography.title,one=measure.height('Ag',t,1e4),line=measure.height('Ag\nAg',t,1e4)-one;
  return {fit:Math.max(1,Math.floor((sl.titleBox.height-one+.5)/line)+1),lines:titles.map(x=>Math.round((measure.height(x,t,sl.titleBox.width)-one)/line)+1)};
}
export async function composeSizes(contract,{fonts}={}) {
  validateBrandContract(contract,{medium:'slides'});
  const sl=contract.design.slides,sp=sl.spacing??{},inset=sp.inset??16,measure=await measurer(contract,fonts),t=sl.typography;
  const line=role=>round(measure.height('Ag',t[role],400)),lines=Math.max(1,[1,2,3].filter(n=>measure.height(Array(n).fill('Ag').join('\n'),t.title,sl.titleBox.width)<=sl.titleBox.height+.5).pop()??1);
  const body=contract.medium.delivery==='live'?'body':'bodyReference';
  return `Sizes for ${contract.identity.id}, in points.
Content area ${round(sl.contentBox.width)} wide by ${round(sl.contentBox.height)} high. The title holds ${lines} line${lines>1?'s':''} at ${t.title.size}pt across ${round(sl.titleBox.width)}.
Gaps: tight ${inset/2}, normal ${inset}, wide ${sp.column??28}. A box pads its content by ${inset} on each side. An icon is ${sl.icon?.size??48} square, a badge ${Math.round((sl.icon?.size??48)*.6)}, and a rule takes ${inset/2}.
One line of text needs: ${Object.keys(t).filter(k=>!['title','code'].includes(k)).map(k=>`${k} ${line(k)}`).join(', ')}. Text with no textRole uses ${body}, the size for a deck delivered ${contract.medium.delivery==='live'?'live':'for reading'}. Do not step below it to make content fit.
Code spans (\`name\`) are set in ${codeFamily(contract)}${t.code?', the brand\'s code type':', as the brand names no code type'}, at the size of the words around them.
Supporting fills for a direction that names no meanings, with ${t.title.colorRole} as its focal: ${supportingRoles(contract,{focal:t.title.colorRole,neutral:'canvasSecondary'}).join(', ')||'none; this palette has no other accent'}. Tint and bar cards take them; give them meanings for a long deck.${sl.fills?.tints===false?'\nThis brand does not allow tints: a tint card is drawn as a neutral bar card with a strip of its fill color. Use bar cards.':''}`;
}
export async function compileComposition(comp,contract,{fonts}={}) {
  // Structure and fit are reported together: slides that break a rule are skipped, the rest are still laid out.
  comp=branded(expanded(comp),contract);
  const problems=[],summary=validateComposition(comp,contract,{collect:problems});
  const d=contract.design,sl=d.slides,roles=sl.typography,colors=d.colors,sp=sl.spacing??{},inset=sp.inset??16;
  const gapSize={none:0,tight:inset/2,normal:inset,wide:sp.column??28};
  const bodyRole=contract.medium.delivery==='live'?'body':'bodyReference',measure=await measurer(contract,fonts);
  const iconSize=sl.icon?.size??48;
  // Author text becomes the words drawn and the ranges set in the code font. The code font is found only when needed.
  let usedCode=false;const say=raw=>{const {text,code}=codeSpans(raw);if(!code.length)return {text};usedCode=true;return {text,code};};
  if(JSON.stringify(comp).includes('`'))await measure.code();
  const scene={version:2,title:comp.title,mode:'new',canvas:sl.canvas,theme:brandTheme(contract),slides:[]},structure={groups:[],connectors:[],icons:[],...(sl.icon?.library?{hasIconLibrary:true}:{}),layouts:[],adjusted:[],reading:[],unspoken:[],direction:comp.direction??null,...(summary.supporting?.length?{supporting:summary.supporting}:{}),briefs:[]},room=[],dir=comp.direction;

  const style=n=>roles[n.textRole??bodyRole];
  // Text and icons keep their own size; everything else shares the space that is left.
  const badgeSize=Math.round(iconSize*.6),ruleSpace=inset/2,barWidth=6;
  // A failed or struck box's × badge sits in its top-right corner; its words and children keep clear of that column.
  // The badge is never smaller than the × it holds needs, in the brand's caption type.
  const stateSide=Math.max(Math.round(badgeSize*.8),Math.ceil(measure.height('×',{...roles.caption,bold:true},1e4))),reserveFor=n=>n.type==='box'&&['failed','struck'].includes(n.state)&&(shapeKinds[n.shape??'rect'][3]===1&&shapeKinds[n.shape??'rect'][4]===1)?Math.max(0,stateSide+inset/4-inset+2):0;
  const flexible=n=>!['text','icon','badge','rule','table'].includes(n.type);
  // A table is set in the brand's table style; each row is as tall as its tallest cell.
  const tableStyle={size:sl.table?.fontPt??roles.bodyReference?.size??18,pad:sl.table?.paddingPt??8};
  const tableWidths=(n,width)=>{const w=n.widths??n.rows[0].map(()=>1),total=w.reduce((a,v)=>a+v,0);return w.map(v=>width*v/total);};
  // A chart needs room for its axis labels and title; a source beneath it is a caption line.
  const chartLabel=sl.chart?.axisFontPt??roles.caption.size;
  const chartCaption=(n,width)=>n.source===undefined?0:measure.height(n.source,roles.caption,width)+inset/4;
  const chartNeed=(n,width)=>chartLabel*(n.title?7.5:6)+chartCaption(n,width);
  const tableRows=(n,width)=>{const widths=tableWidths(n,width);return n.rows.map((row,r)=>Math.max(...row.map((cell,c)=>measure.height(cell||' ',{size:tableStyle.size,bold:r===0},Math.max(8,widths[c]-tableStyle.pad*2+7.2))-7.2+tableStyle.pad*2)));};
  const gapOf=n=>gapSize[n.gap??'normal'];
  // In a row an icon takes its own width, as text takes its own height in a column; a weight on it opts back into sharing.
  const rowWidths=(n,width)=>{
    const kids=n.children,fixed=k=>k.weight!==undefined?0:k.type==='icon'?iconSize:k.type==='badge'?badgeSize:k.type==='rule'?ruleSpace:0,own=k=>fixed(k)>0,total=kids.reduce((a,k)=>a+(own(k)?0:k.weight??1),0);
    if(!total){const each=(width-gapOf(n)*(kids.length-1))/kids.length;return kids.map(()=>each);}
    const usable=width-gapOf(n)*(kids.length-1)-kids.reduce((a,k)=>a+fixed(k),0);
    // Too narrow for the icons themselves: share as before, so the icon's own check reports the width it lacks.
    if(!(usable>0)){const all=kids.reduce((a,k)=>a+(k.weight??1),0),span=width-gapOf(n)*(kids.length-1);return kids.map(k=>span*(k.weight??1)/all);}
    return kids.map(k=>own(k)?fixed(k):usable*(k.weight??1)/total);
  };
  const need=(n,width)=>{
    if(!(width>7.2))return Infinity; // narrower than the text insets: nothing can be laid out
    if(n.type==='text')return measure.height(n.text,style(n),width);
    if(n.type==='spacer'||n.type==='free'||n.type==='ring')return 0;
    if(n.type==='image')return inset*4;
    if(n.type==='table')return tableRows(n,width).reduce((a,h)=>a+h,0);
    if(n.type==='chart')return chartNeed(n,width);
    if(n.type==='icon')return iconSize;
    if(n.type==='badge')return badgeSize;
    if(n.type==='rule')return ruleSpace;
    if(n.type==='box') {
      if(n.text!==undefined) {
        // Rectangles pad their text by the brand inset; other presets already confine text to an inner area.
        const [,,,fx,fy]=shapeKinds[n.shape??'rect'];
        if(fx===1&&fy===1)return measure.height(n.text,style(n),width-inset*2-reserveFor(n))+inset*2;
        return fx*width>7.2?measure.height(n.text,style(n),fx*width)/fy:Infinity;
      }
      if(n.children) {
        // A card's content sits inside the shape's own text area, so a diamond or an ellipse holds less than its bounds.
        const [,,,fx,fy]=shapeKinds[n.shape??'rect'],column={type:'stack',direction:'column',gap:n.gap,children:n.children};
        return fx===1&&fy===1?need(column,Math.max(1,width-inset*2-reserveFor(n)))+inset*2:need(column,Math.max(1,fx*width))/fy;
      }
      // An empty box is a drawn area, such as one segment of a bar, and can be as small as its share.
      return 0;
    }
    if(n.type==='grid'){const rows=Math.ceil(n.children.length/n.columns),w=(width-gapOf(n)*(n.columns-1))/n.columns;return rows*Math.max(...n.children.map(k=>need(k,w)))+gapOf(n)*(rows-1);}
    if(n.direction==='row'){const widths=rowWidths(n,width);return Math.max(...n.children.map((k,i)=>need(k,widths[i])));}
    return n.children.reduce((a,k)=>a+need(k,width),0)+gapOf(n)*(n.children.length-1);
  };

  const titleFit=(s,into)=>{
    const title=roles.title,needs=measure.height(s.title,title,sl.titleBox.width);
    if(!(needs>sl.titleBox.height+.5))return;
    const one=measure.height('Ag',title,1e4),line=measure.height('Ag\nAg',title,1e4)-one,fit=Math.max(1,Math.floor((sl.titleBox.height-one+.5)/line)+1);
    into.push(`${s.id}/title: needs ${round(needs)}pt of height but has ${round(sl.titleBox.height)}pt: it runs to ${Math.round((needs-one)/line)+1} lines of ${title.size}pt and ${fit} fit${fit===1?'s':''}; shorten the title`);
  };
  for(const s of comp.slides) try {
    // A slide that breaks a rule is not laid out, but its title can still be measured.
    if(summary.bad.has(s?.id)){if(s&&!s.layout&&str(s.title)&&str(s.id))titleFit(s,problems);continue;}
    // Every part of a slide that cannot fit is reported, not only the first.
    const elements=[],rects=new Map(),rings=new Map(),labels=[],focalId=s.brief?.focal,tight=[],sizes={body:0,reading:[]};let ruled=0;
    // In a live deck, text set in the reading size has been shrunk to fit. Count it against text left at the live size.
    const sized=n=>{if(bodyRole!=='body'||!roles.bodyReference||!(roles.bodyReference.size<roles.body.size))return;const role=n.textRole??bodyRole;if(role==='body')sizes.body++;else if(role==='bodyReference')sizes.reading.push(n.id);};
    // Text keeps its role color where that is readable on the surface behind it; otherwise it takes the brand's on-color.
    // Plain ink also gives way to the on-color wherever the on-color reads better, so a mid-dark fill gets light text.
    const onColor=colors.onAccent??colors.canvasPrimary,inks=[colors.inkDeep,colors.inkPrimary,colors.inkSecondary].filter(Boolean);
    const ink=(wanted,surface,st)=>{
      if(contrastRatio(wanted,surface)<(st.size>=18||st.bold&&st.size>=14?3:4.5))return [colors.onAccent,colors.canvasPrimary,colors.inkDeep].filter(Boolean).sort((a,b)=>contrastRatio(b,surface)-contrastRatio(a,surface))[0];
      return onColor&&inks.includes(wanted)&&contrastRatio(onColor,surface)>contrastRatio(wanted,surface)?onColor:wanted;
    };
    const fillRole=n=>dir&&n.id===focalId?dir.focal:n.fill??dir?.neutral??'canvasSecondary';
    // A muted, struck or failed node is quieted: secondary ink, and a muted or struck card is the neutral panel, never a bare
    // outline. Only a struck text is struck through; a struck card keeps its words readable and carries an × badge.
    // The point of the slide is never quieted.
    const canvasHex=colors.canvasPrimary??'#FFFFFF',mutedInk=colors.inkSecondary??colors.inkDeep,neutralHex=colors[dir?.neutral??'canvasSecondary'];
    const alarm=colors.statusCritical&&!(dir&&colors.statusCritical.toUpperCase()===colors[dir.focal].toUpperCase())?colors.statusCritical:colors.inkDeep;
    const quiet=n=>Boolean(n.state&&n.state!=='normal'&&n.id!==focalId),struck=n=>quiet(n)&&n.type==='text'&&n.state==='struck';
    const put=(element,members)=>{elements.push(element);members?.push(element.id);return element;};
    // Without the brand font, measurement is an estimate: a refusal that rests on it is reported to look at, not enforced.
    const unverified=detail=>{const [where]=detail.split(':');(structure.unverifiedFit??=[]).push({slide:s.id,id:where.split('/')[1]??s.id,detail});};
    // A column's shortfall is the sum of its parts, so the message lists them: the part to change is rarely the column itself.
    const parts=(n,width)=>{const kids=n.type==='box'?n.children:n.type==='stack'&&n.direction==='column'?n.children:null;if(!kids||kids.length<2)return '';const g=gapOf(n),w=n.type==='box'?Math.max(1,width-inset*2):width;return ` (${kids.map(k=>`${k.id??k.type} ${round(need(k,w))}`).join(' + ')}${g?`, plus ${kids.length-1} gap${kids.length>2?'s':''} of ${g}`:''}${n.type==='box'?`, plus padding of ${inset*2}`:''})`;};
    // Text shortfalls are also given in lines, which is the unit an author can act on.
    const inLines=(n,rect,required)=>{
      const plain=n.type==='text',boxed=n.type==='box'&&n.text!==undefined&&shapeKinds[n.shape??'rect'][3]===1&&shapeKinds[n.shape??'rect'][4]===1;
      if(!plain&&!boxed)return '';
      const st=style(n),one=measure.height('Ag',st,1e4),line=measure.height('Ag\nAg',st,1e4)-one,pad=one-line+(boxed?inset*2:0);
      if(!(line>0))return '';
      const runs=Math.max(1,Math.round((required-pad)/line)),fit=Math.max(0,Math.floor((rect.height-pad+.5)/line));
      return `: the text runs to ${runs} line${runs===1?'':'s'} of ${st.size}pt and ${fit===0?'none fit':fit===1?'1 fits':`${fit} fit`}`;
    };
    const short=(n,rect,required)=>{
      if(!Number.isFinite(required))fail(`${s.id}/${n.id??n.name??n.type}`,'has no usable room; use fewer siblings, less nesting or larger weights');
      tight.push(`${s.id}/${n.id??n.name??n.type}: needs ${round(required)}pt of height but has ${round(rect.height)}pt at ${round(rect.width)}pt wide${parts(n,rect.width)}${inLines(n,rect,required)}; shorten the text, split the slide or restructure`);
    };
    // A role's own color may be one the direction has given a job (the focal, or a meaning). Ordinary text does not borrow it.
    const taken=dir?new Set([dir.focal,...Object.keys(dir.meanings??{})].map(role=>colors[role].toUpperCase())):new Set();
    const roleColor=st=>taken.has(colors[st.colorRole].toUpperCase())?colors.inkDeep:colors[st.colorRole];
    const textProps=(n,surface)=>{const st=style(n);return {fontSize:st.size,bold:st.bold,color:quiet(n)?ink(mutedInk,surface,st):n.color?colors[n.color]:dir&&n.id===focalId&&n.type==='text'?colors[dir.focal]:ink(roleColor(st),surface,st),...(n.align&&n.align!=='stretch'?{align:{start:'left',center:'center',end:'right'}[n.align]}:{}),...(struck(n)?{strike:true}:{})};};
    const box=r=>({x:round(r.x),y:round(r.y),width:round(r.width),height:round(r.height)});

    // A state on a box carries to what it holds: whatever the box's state, its contents are muted.
    const inherit=(n,mood)=>{
      if(!n||typeof n!=='object')return n;
      const here=['box','text'].includes(n.type)?n.state??mood:undefined,pass=['box','text'].includes(n.type)?here&&here!=='normal'?'muted':undefined:mood;
      return {...n,...(here&&here!=='normal'?{state:here}:{}),...(Array.isArray(n.children)?{children:n.children.map(k=>inherit(k,pass))}:{}),...(n.hub?{hub:inherit(n.hub,pass)}:{})};
    };
    const place=(n,rect,members,surface=colors.canvasPrimary??'#FFFFFF')=>{
      // A spacer may be any size, and an icon reports the width it lacks rather than a general lack of room.
      if(n.type==='spacer')return;
      if(n.type==='icon'&&rect.width<iconSize-.5)fail(`${s.id}/${n.id}`,`needs ${round(iconSize)}pt of width for an icon but has ${round(Math.max(0,rect.width))}pt`);
      if(n.type!=='rule'&&n.type!=='badge'&&(!(rect.width>inset)||!(rect.height>0)))fail(`${s.id}/${n.id??n.name??n.type}`,'has no usable room; use fewer siblings, less nesting or larger weights');
      // Leaves and column stacks own the fit check, so the error names the node to fix.
      const checks=!n.children||n.type==='stack'&&n.direction==='column';
      if(checks){const required=need(n,rect.width);if(required>rect.height+.5){short(n,rect,required);return;}}
      // A word wider than its line would be broken mid-word by every renderer, so it is refused like any other shortfall.
      if(typeof n.text==='string'&&['text','box'].includes(n.type)) {
        const [,,,fx]=shapeKinds[n.shape??'rect'],room=n.type==='text'?rect.width:fx===1?rect.width-inset*2-reserveFor(n):rect.width*fx,st=style(n);
        // A renderer may break at a space or a hyphen, never inside a word.
        const word=measure.widest(n.text,st);
        if(word&&word.width>room+.5){const message=`${s.id}/${n.id}: the word "${word.word}" needs ${round(word.width)}pt but the text is ${round(room)}pt wide; widen the node, shorten the word or split it where a reader would`;if(measure.exact){tight.push(message);return;}unverified(message);}
      }
      if(n.type==='table') {
        // The same holds in each column of a table. Only the widest word of a column is reported, because it decides the column's width.
        const wide=tableWidths(n,rect.width).flatMap((w,c)=>{const room=w-tableStyle.pad*2+7.2,word=n.rows.map((row,r)=>measure.widest(row[c],{size:tableStyle.size,bold:r===0})).filter(Boolean).sort((a,b)=>b.width-a.width)[0];
          return word&&word.width>room+.5?[`${s.id}/${n.id}: the word "${word.word}" in column ${c+1} needs ${round(word.width-7.2)}pt but the column leaves ${round(Math.max(0,room-7.2))}pt; give the column a larger share in widths, shorten the word or split it where a reader would`]:[];});
        if(wide.length&&measure.exact){tight.push(...wide);return;}
        wide.forEach(unverified);
      }
      if(n.id)rects.set(n.id,rect);
      const own=n.group?[]:members;
      if(n.type==='spacer')return;
      if(n.type==='text'){sized(n);put({id:n.id,type:'text',...box(rect),...say(n.text),...textProps(n,surface)},own);return;}
      if(n.type==='icon') {
        // Icons are copied from the brand library as native geometry at render time, so the scene only reserves a centred square.
        if(rect.width<iconSize-.5)fail(`${s.id}/${n.id}`,`needs ${round(iconSize)}pt of width for an icon but has ${round(rect.width)}pt`);
        if(!sl.icon?.library)fail(`${s.id}/${n.id}`,'uses an icon, but the brand contract names no icon library');
        const side=Math.min(rect.width,rect.height,iconSize*2),slot={x:rect.x+(rect.width-side)/2,y:rect.y+(rect.height-side)/2,width:side,height:side};
        // order is the icon's place in the slide's drawing order, so the emitter can draw and group it with its neighbours.
        const iconStyle=n.style??sl.icon?.style,role=n.color??sl.icon?.colorRole,tint=role?colors[role]:undefined;
        // A solid disc takes whichever of the on-color and the ink reads better on it; the other styles draw the icon itself in the color.
        const glyph=tint&&(iconStyle??'solid')==='solid'?[onColor,colors.inkDeep].filter(Boolean).sort((a,b)=>contrastRatio(b,tint)-contrastRatio(a,tint))[0]:undefined;
        rects.set(n.id,slot);structure.icons.push({slide:s.id,id:n.id,icon:n.icon,order:elements.length,...box(slot),...(iconStyle?{style:iconStyle}:{}),...(tint?{color:tint}:{}),...(glyph?{glyph}:{}),...(iconStyle&&iconStyle!=='solid'?{surface}:{})});own?.push(n.id);return;
      }
      if(n.type==='image'){put({id:n.id,type:'image',...box(rect),src:n.src,alt:n.alt,fit:n.fit??'contain'},own);return;}
      if(n.type==='table') {
        // A table stays out of any group: a grouped table does not survive every import.
        const heights=tableRows(n,rect.width).map(round),widths=tableWidths(n,rect.width).map(round),t=sl.table??{};
        widths[widths.length-1]=round(rect.width-widths.slice(0,-1).reduce((a,v)=>a+v,0));
        put({id:n.id,type:'table',x:round(rect.x),y:round(rect.y),width:round(rect.width),height:round(heights.reduce((a,v)=>a+v,0)),rows:n.rows,fontSize:tableStyle.size,padding:tableStyle.pad,columnWidths:widths,rowHeights:heights,
          color:colors.inkDeep,headerFill:colors[t.headerFillRole]??colors.canvasSecondary,headerColor:colors[t.headerTextRole]??colors.inkDeep,bodyFill:colors.canvasPrimary??'#FFFFFF'});return;
      }
      if(n.type==='chart') {
        // Like a table, a chart stays out of any group. Its colors are the brand's chart colors in order.
        const caption=chartCaption(n,rect.width),cap=roles.caption,height=rect.height-caption;
        put({id:n.id,type:'chart',x:round(rect.x),y:round(rect.y),width:round(rect.width),height:round(height),chartType:n.kind,
          series:n.data.series.map(x=>({name:x.name,labels:[...n.data.categories],values:[...x.values]})),source:n.source??s.source??s.sources.join(', '),
          colors:sl.chart.seriesRoles.map(role=>colors[role]),labelSize:chartLabel,...(n.title!==undefined?{title:n.title}:{}),...(n.units!==undefined?{units:n.units}:{})});
        if(caption)put({id:`${n.id}_source`,type:'text',x:round(rect.x),y:round(rect.y+rect.height-caption+inset/4),width:round(rect.width),height:round(caption-inset/4),text:n.source,fontSize:cap.size,bold:cap.bold,color:colors[cap.colorRole]});
        return;
      }
      if(n.type==='rule') {
        // A thin line across a column, or down a row, centred in the little room it takes.
        const across=rect.width>=rect.height,id=n.id??`${s.id}_rule${++ruled}`;
        put({id,type:'line',x:round(across?rect.x:rect.x+rect.width/2),y:round(across?rect.y+rect.height/2:rect.y),width:round(across?rect.width:1),height:round(across?1:rect.height),color:colors.inkSecondary??colors.inkDeep,weight:1,arrow:false,flipH:false,flipV:false},own);return;
      }
      if(n.type==='badge') {
        if(rect.width<badgeSize-.5)fail(`${s.id}/${n.id}`,`needs ${badgeSize}pt of width for a badge but has ${round(Math.max(0,rect.width))}pt`);
        const side=Math.min(rect.width,rect.height,badgeSize),fillColor=colors[n.fill??'inkDeep'],st={...roles.caption,bold:true};
        put({id:n.id,type:'shape',shape:'ellipse',x:round(rect.x+(rect.width-side)/2),y:round(rect.y+(rect.height-side)/2),width:round(side),height:round(side),fill:fillColor,text:n.text.trim(),fontSize:st.size,bold:true,color:ink(colors.inkDeep,fillColor,st),align:'center'},own);return;
      }
      if(n.type==='box') {
        // Solid is a filled shape. Tint is a light surface of its color. Outline is a line in the box's color on whatever is behind it.
        // Bar is a neutral card with a strip of the color down its left edge.
        const look=n.style??'solid',point=dir&&n.id===focalId,accent=point?dir.focal:n.fill??(colors.inkSecondary?'inkSecondary':'inkDeep'),soft=quiet(n),failed=soft&&n.state==='failed',calm=soft&&!failed,marked=failed||soft&&n.state==='struck';
        // A muted or struck card is the neutral panel, whatever its style, so it never reads as an empty wireframe box. On a
        // surface of that same panel it takes the canvas color instead, so it still reads as a card. Both are brand colors.
        const quietFill=contrastRatio(surface,neutralHex)<1.1?canvasHex:neutralHex;
        // A brand that forbids tints draws a failed card on its plain canvas color, not a lightened one.
        const surfaceFill=calm?quietFill:look==='bar'?neutralHex:soft?(sl.fills?.tints===false?canvasHex:mix(neutralHex,canvasHex,.45)):look==='tint'?tintOf(colors[fillRole(n)],canvasHex):colors[fillRole(n)];
        const base=look==='outline'&&!calm?{id:n.id,type:'shape',...box(rect),shape:n.shape??'rect',stroke:soft?mutedInk:colors[accent],strokeWeight:soft?1:point?3:1.5}
          :{id:n.id,type:'shape',...box(rect),shape:n.shape??'rect',fill:surfaceFill,...(look==='tint'&&point?{stroke:colors[dir.focal],strokeWeight:2}:failed?{stroke:mutedInk,strokeWeight:1}:{})};
        // A failed box keeps its words readable: a status-colored dashed edge and an × badge mark it, not lines drawn across it.
        if(failed)Object.assign(base,{stroke:alarm,strokeWeight:1.5,dash:'dash'});
        const behind=base.fill??surface,strip=look==='bar'?{id:`${n.id}_bar`,type:'shape',shape:'rect',x:round(rect.x),y:round(rect.y),width:barWidth,height:round(rect.height),fill:soft?mutedInk:colors[accent]}:null;
        // The badge is the status color on a failed card, and secondary ink on a struck one: "none here", not "broken".
        const reserve=reserveFor(n),badge=()=>{if(!marked)return null;const side=stateSide,st={...roles.caption,bold:true},mark=failed?alarm:mutedInk;return {id:`${n.id}_state`,type:'shape',shape:'ellipse',x:round(rect.x+rect.width-side-inset/4),y:round(rect.y+inset/4),width:side,height:side,fill:mark,text:'×',fontSize:st.size,bold:true,color:ink(onColor??colors.inkDeep,mark,st),align:'center'};};
        if(n.text!==undefined) {
          sized(n);
          if(!strip&&!marked){put({...base,...say(n.text),...textProps(n,behind)},own);return;}
          const members=[];
          if(strip){
            // The words sit in their own box, clear of the strip, so every emitter insets them the same way.
            put(base,members);put(strip,members);
            put({id:`${n.id}_text`,type:'text',x:round(rect.x+inset),y:round(rect.y),width:round(rect.width-inset*2-reserve),height:round(rect.height),...say(n.text),...textProps(n,behind)},members);
          } else if(reserve) {
            // The words of a failed or struck box sit in their own box, centred as a box's words are and clear of the badge.
            const width=rect.width-inset*2-reserve,height=Math.min(rect.height,measure.height(n.text,style(n),width));
            put(base,members);put({id:`${n.id}_text`,type:'text',x:round(rect.x+inset),y:round(rect.y+(rect.height-height)/2),width:round(width),height:round(height),...say(n.text),...textProps(n,behind)},members);
          } else put({...base,...say(n.text),...textProps(n,behind)},members);
          if(marked)put(badge(),members);
          structure.groups.push({slide:s.id,id:`${n.id}_group`,members});own?.push(...members);return;
        }
        const inner=[];put(base,inner);if(strip)put(strip,inner);
        const [,,,fx,fy]=shapeKinds[base.shape],area=fx===1&&fy===1?{x:rect.x+inset,y:rect.y+inset,width:rect.width-inset*2-reserve,height:rect.height-inset*2}:{x:rect.x+rect.width*(1-fx)/2,y:rect.y+rect.height*(1-fy)/2,width:rect.width*fx,height:rect.height*fy};
        if(n.children)place({type:'stack',direction:'column',gap:n.gap,align:n.align,children:n.children,name:n.id},area,inner,behind);
        if(marked)put(badge(),inner);
        if(inner.length>1)structure.groups.push({slide:s.id,id:`${n.id}_group`,members:inner});
        own?.push(...inner);return;
      }
      const g=gapOf(n);
      if(n.type==='free'){for(const k of n.children)place(k,{x:rect.x+k.at.x*rect.width,y:rect.y+k.at.y*rect.height,width:k.at.width*rect.width,height:k.at.height*rect.height},own,surface);}
      else if(n.type==='ring') {
        // Children sit at equal steps around an ellipse, the first at the top, going clockwise; a hub sits in the middle.
        const count=n.children.length,share=count<=4?.3:count<=6?.25:.21,w=rect.width*share,h=rect.height*(count<=4?.3:.26),rx=(rect.width-w)/2,ry=(rect.height-h)/2,cx=rect.x+rect.width/2,cy=rect.y+rect.height/2;
        n.children.forEach((k,i)=>{const angle=-Math.PI/2+i*2*Math.PI/count;place(k,{x:cx+rx*Math.cos(angle)-w/2,y:cy+ry*Math.sin(angle)-h/2,width:w,height:h},own,surface);});
        // An edge between two children bends around the outside of the ring, so each child remembers the center.
        const center={x:cx,y:cy},remember=k=>{if(k.id)rings.set(k.id,center);for(const c of k.children??[])remember(c);};n.children.forEach(remember);
        if(n.hub)place(n.hub,{x:cx-rect.width*.16,y:cy-rect.height*.17,width:rect.width*.32,height:rect.height*.34},own,surface);
      }
      else if(n.type==='grid') {
        const rows=Math.ceil(n.children.length/n.columns),w=(rect.width-g*(n.columns-1))/n.columns,h=(rect.height-g*(rows-1))/rows;
        n.children.forEach((k,i)=>place(k,{x:rect.x+(i%n.columns)*(w+g),y:rect.y+Math.floor(i/n.columns)*(h+g),width:w,height:h},own,surface));
      }
      else if(n.direction==='row') {
        const widths=rowWidths(n,rect.width);let x=rect.x;
        n.children.forEach((k,i)=>{
          if(!(widths[i]>inset)&&!['spacer','icon','badge','rule'].includes(k.type))fail(`${s.id}/${k.id??k.type}`,'has no usable room; use fewer siblings, less nesting or larger weights');
          const min=need(k,widths[i]);
          if(min>rect.height+.5){short(k,{width:widths[i],height:rect.height},min);x+=widths[i]+g;return;}
          // Stretch fills the row. Any other alignment gives a child the height its content needs; a child with nothing to measure still fills.
          const hug=(n.align??'stretch')!=='stretch'&&(!flexible(k)||['box','stack','grid'].includes(k.type)&&min>0);
          const h=hug?min:rect.height;
          const y=rect.y+{start:0,stretch:0,center:(rect.height-h)/2,end:rect.height-h}[n.align??'stretch'];
          place(k,{x,y,width:widths[i],height:h},own,surface);x+=widths[i]+g;
        });
      }
      else {
        const kids=n.children,mins=kids.map(k=>need(k,rect.width)),flex=kids.map(flexible),gaps=g*(kids.length-1);
        const fixed=mins.reduce((a,m,i)=>a+(flex[i]?0:m),0),weight=kids.reduce((a,k,i)=>a+(flex[i]?k.weight??1:0),0),pool=rect.height-gaps-fixed;
        let heights=kids.map((k,i)=>flex[i]?pool*(k.weight??1)/weight:mins[i]);
        if(heights.some((h,i)=>h<mins[i]-.5)) {
          const asked=heights,spare=rect.height-gaps-mins.reduce((a,m)=>a+m,0);heights=kids.map((k,i)=>flex[i]?mins[i]+spare*(k.weight??1)/weight:mins[i]);
          // Explicit weights are a stated proportion. When content forces a different one, say so instead of drawing it silently.
          if(kids.some((k,i)=>flex[i]&&k.weight!==undefined))kids.forEach((k,i)=>{if(flex[i]&&Math.abs(heights[i]-asked[i])>1)structure.adjusted.push({slide:s.id,id:k.id??k.type,asked:round(asked[i]),got:round(heights[i])});});
        }
        const used=heights.reduce((a,h)=>a+h,0)+gaps;
        let y=rect.y+(weight?0:{start:0,stretch:0,center:(rect.height-used)/2,end:rect.height-used}[n.align??'start']);
        kids.forEach((k,i)=>{place(k,{x:rect.x,y,width:rect.width,height:heights[i]},own,surface);y+=heights[i]+g;});
      }
      if(n.group){if(own.length>1)structure.groups.push({slide:s.id,id:n.id,members:own});members?.push(...own);}
    };

    const title=roles.title,furniture=[];if(!s.layout)titleFit(s,tight);
    let area={...sl.contentBox},titleBox=sl.titleBox;
    if(!s.layout) {
      const cap=roles.caption,capColor=colors[cap.colorRole],muted=colors.inkSecondary??colors.inkDeep,gap=inset/2;
      if(s.subtitle!==undefined) {
        // The native deck writes this into the template's own subtitle line. Here it sits under a one-line title, and the content starts below it.
        const sub=roles.bodyReference??roles[bodyRole],one=measure.height('Ag',sub,1e4),needs=measure.height(s.subtitle,sub,titleBox.width),top=measure.height(s.title,title,titleBox.width);
        if(needs>one+.5)tight.push(`${s.id}/subtitle: runs past one line at ${sub.size}pt; shorten it`);
        titleBox={...titleBox,height:round(Math.min(titleBox.height,top))};
        const y=titleBox.y+titleBox.height;
        furniture.push({id:`${s.id}_subtitle`,type:'text',x:titleBox.x,y:round(y),width:titleBox.width,height:round(one),...say(s.subtitle),fontSize:sub.size,bold:false,color:muted});
        structure.layouts.push({slide:s.id,layout:'@subtitled',placeholders:[`${s.id}_subtitle`]});
        const start=Math.max(area.y,y+one+gap);area.height-=start-area.y;area.y=start;
      }
      if(s.source!==undefined){const h=measure.height(s.source,cap,area.width);area.height-=h;furniture.push({id:`${s.id}_source`,type:'text',x:area.x,y:round(area.y+area.height),width:area.width,height:round(h),...say(s.source),fontSize:cap.size,bold:false,color:capColor});}
      if(s.caveat!==undefined) {
        const c=typeof s.caveat==='string'?{text:s.caveat}:s.caveat,strong={...cap,bold:true},lw=c.label?Math.min(area.width/3,measure.width(c.label,strong)+gap):0,h=measure.height(c.text,cap,area.width-lw);
        area.height-=h;const y=round(area.y+area.height);
        if(c.label)furniture.push({id:`${s.id}_caveat_label`,type:'text',x:area.x,y,width:round(lw),height:round(h),text:c.label,fontSize:cap.size,bold:true,color:colors.inkDeep});
        furniture.push({id:`${s.id}_caveat`,type:'text',x:round(area.x+lw),y,width:round(area.width-lw),height:round(h),...say(c.text),fontSize:cap.size,bold:false,color:capColor});
        area.height-=4;furniture.push({id:`${s.id}_caveat_rule`,type:'line',x:area.x,y:round(area.y+area.height+1),width:area.width,height:1,color:muted,weight:1,arrow:false,flipH:false,flipV:false});
      }
      if(s.source!==undefined||s.caveat!==undefined)area.height-=gap;
      if(!(area.height>inset*2))tight.push(`${s.id}: the subtitle, caveat and source leave no room for content; shorten or drop one`);
    }
    // Without a native template these boxes are the slide, so they must fit like any other. With one, the template's own
    // placeholders hold the words, and checkLayouts measures them there.
    const drawn=s.layout&&!d.nativeTemplate;
    // A cover, section or closing slide has nothing below its words, so its title is set larger, on up to three lines,
    // and the words stand together near the middle of the slide. Words too long for that are held to the ordinary title box.
    let opening=null;
    if(drawn) {
      const body=roles[bodyRole],room=sl.contentBox.y+sl.contentBox.height-titleBox.y,below=['subtitle','detail'].filter(k=>s[k]!==undefined).reduce((sum,k)=>sum+measure.height(s[k],body,area.width)+inset,0);
      for(const size of [Math.round(title.size*1.4),title.size]) {
        const st={...title,size},height=measure.height(s.title,st,titleBox.width),word=measure.widest(s.title,st);
        if(word?.width>titleBox.width+.5||height>measure.height('Ag\nAg\nAg',st,1e4)+.5||height+below>room)continue;
        opening={size,y:titleBox.y+(room-height-below)*.42,height};break;
      }
      if(opening)titleBox={...titleBox,y:round(opening.y),height:round(opening.height)};
      else titleFit(s,tight);
      for(const [key,st,width] of [...(opening?[]:[['title',title,titleBox.width]]),['subtitle',roles[bodyRole],area.width],['detail',roles[bodyRole],area.width]]) {
        const word=s[key]===undefined?null:measure.widest(s[key],st);
        if(word&&word.width>width+.5)tight.push(`${s.id}/${key}: the word "${word.word}" needs ${round(word.width)}pt but the text is ${round(width)}pt wide; shorten the word or split it where a reader would`);
      }
    }
    put({id:`${s.id}_title`,type:'text',...titleBox,text:s.title,role:'title',fontSize:opening?.size??title.size,bold:title.bold,color:colors[title.colorRole]});
    for(const item of furniture)put(item);
    if(s.layout) {
      // The native emitter writes these into the layout's subtitle placeholders; the geometry here serves other emitters.
      const placeholders=[],body=roles[bodyRole],top=opening?titleBox.y+titleBox.height+inset/2:sl.contentBox.y;let y=top;
      for(const key of ['subtitle','detail'])if(s[key]!==undefined){const height=measure.height(s[key],body,sl.contentBox.width);put({id:`${s.id}_${key}`,type:'text',x:sl.contentBox.x,y:round(y),width:sl.contentBox.width,height:round(height),...say(s[key]),fontSize:body.size,bold:body.bold,color:colors[body.colorRole]});placeholders.push(`${s.id}_${key}`);y+=height+inset;}
      const lower=y-inset-top;if(drawn&&!opening&&placeholders.length&&lower>area.height+.5)tight.push(`${s.id}: the ${['subtitle','detail'].filter(k=>s[k]!==undefined).join(' and ')} need${placeholders.length>1?'':'s'} ${round(lower)}pt of height at ${body.size}pt but ${placeholders.length>1?'have':'has'} ${round(area.height)}pt; shorten the text`);
      // A picture goes into the layout's own picture slot, which gives it its place, shape and crop.
      const pictures=[];if(s.picture){put({id:`${s.id}_picture`,type:'image',x:0,y:0,width:sl.canvas.width,height:sl.canvas.height,src:s.picture.src,alt:s.picture.alt,fit:'cover'});pictures.push(`${s.id}_picture`);}
      structure.layouts.push({slide:s.id,layout:s.layout,placeholders,...(drawn?{drawn}:{}),...(pictures.length?{pictures}:{})});
    } else if(area.height>inset*2)place(inherit(s.canvas),area,null);
    if(!s.layout) {
      // A text an arrow points at is sized to its words, so the arrow meets them rather than the empty part of its slot.
      const nodes=new Map(),index=n=>{if(!n||typeof n!=='object')return;if(n.id)nodes.set(n.id,n);(n.children??[]).forEach(index);index(n.hub);};index(s.canvas);
      for(const id of new Set((s.connect??[]).flatMap(c=>[c.from,c.to]))) {
        const n=nodes.get(id),e=elements.find(x=>x.id===id);if(n?.type!=='text'||!e)continue;
        const st=style(n),h=measure.height(n.text,st,e.width),w=Math.min(e.width,measure.width(n.text,st)*1.04+2);
        if(h<e.height-.5)e.height=round(h);
        if(w<e.width-.5){e.x=round(e.x+({center:(e.width-w)/2,right:e.width-w}[alignOf(e)]??0));e.width=round(w);}
        rects.set(id,{x:e.x,y:e.y,width:e.width,height:e.height});
      }
      // Words drawn over other words cannot be read, whatever was meant. Only the area the words cover counts, not empty padding.
      const reach=e=>{
        if(e.role==='title'||!(e.type==='text'||e.type==='shape'&&e.text))return null;
        const st={size:e.fontSize,bold:e.bold},[,,,fx,fy]=shapeKinds[e.shape??'rect'],pad=e.type==='shape'&&fx===1&&fy===1?inset:0;
        const a=e.type==='shape'?{x:e.x+e.width*(1-fx)/2+pad,y:e.y+e.height*(1-fy)/2+pad,width:e.width*fx-pad*2,height:e.height*fy-pad*2}:e;
        if(!(a.width>7.2&&a.height>0))return null;
        const h=Math.min(a.height,measure.height(e,st,a.width)),w=Math.min(a.width,measure.width(e,st));
        return {x:a.x+({center:(a.width-w)/2,right:a.width-w}[alignOf(e)]??0),y:e.type==='shape'?a.y+(a.height-h)/2:a.y,width:w,height:h};
      };
      const worded=elements.map(e=>({e,r:reach(e)})).filter(x=>x.r);
      worded.forEach(({e:b,r:rb},j)=>{
        const hit=worded.slice(0,j).find(({e:a,r:ra})=>Math.min(ra.x+ra.width,rb.x+rb.width)-Math.max(ra.x,rb.x)>1&&Math.min(ra.y+ra.height,rb.y+rb.height)-Math.max(ra.y,rb.y)>1);
        if(hit){const message=`${s.id}/${b.id}: its words overlap the words of ${hit.e.id}; give each its own room, move or resize one, or join them into one node`;if(measure.exact)tight.push(message);else unverified(message);}
      });
    }
    if(!s.layout) {
      // Words over a picture need something solid behind them: contrast against a photograph cannot be checked, and
      // a see-through scrim changes a brand color. A filled box painted between the picture and the words does it.
      const hits=(a,b)=>a.x<b.x+b.width-.5&&b.x<a.x+a.width-.5&&a.y<b.y+b.height-.5&&b.y<a.y+a.height-.5,inside=(a,b)=>a.x>=b.x-.5&&a.y>=b.y-.5&&a.x+a.width<=b.x+b.width+.5&&a.y+a.height<=b.y+b.height+.5;
      elements.forEach((e,i)=>{
        if(!(e.type==='text'&&e.role!=='title'||e.type==='shape'&&e.text&&!e.fill))return;
        const bare=elements.slice(0,i).some((p,at)=>p.type==='image'&&hits(e,p)&&!elements.slice(at+1,i).some(b=>b.type==='shape'&&b.fill&&inside(e,b)));
        if(bare)tight.push(`${s.id}/${e.id}: sits over an image with nothing solid behind it. Put the words in a filled box, so they stay readable whatever the picture shows`);
      });
    }
    if(tight.length){problems.push(...tight);continue;}
    // A slide presented live needs something for the presenter to say.
    if(bodyRole==='body'&&!s.layout&&!(typeof s.notes==='string'&&s.notes.trim()))structure.unspoken.push(s.id);
    if(sizes.reading.length>1&&sizes.reading.length>sizes.body)structure.reading.push({slide:s.id,nodes:sizes.reading,size:roles.bodyReference.size,live:roles.body.size});
    if(!s.layout){const used=need(s.canvas,area.width);if(Number.isFinite(used))room.push({slide:s.id,needs:round(used),has:round(area.height)});}
    if(s.brief?.relation==='overlap') {
      // Overlap is geometric: two shapes must intersect without one simply sitting inside the other.
      const shapes=elements.filter(e=>e.type==='shape'),inside=(a,b)=>a.x>=b.x&&a.y>=b.y&&a.x+a.width<=b.x+b.width&&a.y+a.height<=b.y+b.height;
      const crossing=shapes.some((a,i)=>shapes.slice(i+1).some(b=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height&&!inside(a,b)&&!inside(b,a)));
      if(!crossing)fail(s.id,'relation "overlap" is not drawn. Make two shapes intersect in a free container, or set the relation to "none" if the words are enough');
    }
    if(s.brief||s.layout)structure.briefs.push({slide:s.id,...(s.brief?.relation?{relation:s.brief.relation}:{}),...(focalId?{focal:focalId}:{}),rhythm:s.brief?.rhythm??(s.layout?'anchor':'dense')});

    for(const c of s.connect??[]) {
      const a=rects.get(c.from),b=rects.get(c.to),ac={x:a.x+a.width/2,y:a.y+a.height/2},bc={x:b.x+b.width/2,y:b.y+b.height/2};
      // An edge runs the way the layout does: across between parts of a row, down between parts of a column. A parent
      // above its children therefore leads off downward even to the child far to one side. Where the layout does not
      // say, it runs along the longer distance.
      let horizontal=axisBetween(s.canvas,c.from,c.to)??Math.abs(bc.x-ac.x)>=Math.abs(bc.y-ac.y),turns;
      const bent=c.route&&c.route!=='straight',center=rings.get(c.from);
      let p1=horizontal?{x:bc.x>ac.x?a.x+a.width:a.x,y:ac.y}:{x:ac.x,y:bc.y>ac.y?a.y+a.height:a.y};
      let p2=horizontal?{x:bc.x>ac.x?b.x:b.x+b.width,y:bc.y}:{x:bc.x,y:bc.y>ac.y?b.y:b.y+b.height};
      if(bent&&center&&center===rings.get(c.to)) {
        // Around a ring a bent edge turns once: it leaves one node sideways and meets the next end-on, or the reverse,
        // whichever puts the corner further from the center. Nodes too nearly level for a corner keep the usual route.
        const dx=Math.abs(bc.x-ac.x),dy=Math.abs(bc.y-ac.y),far=p=>Math.hypot(p.x-center.x,p.y-center.y);
        const across=dx>a.width/2&&dy>b.height/2?{x:bc.x,y:ac.y}:null,down=dy>a.height/2&&dx>b.width/2?{x:ac.x,y:bc.y}:null;
        const corner=across&&down?(far(across)>=far(down)?across:down):across??down;
        if(corner){turns=1;horizontal=corner===across;
          p1=horizontal?{x:bc.x>ac.x?a.x+a.width:a.x,y:ac.y}:{x:ac.x,y:bc.y>ac.y?a.y+a.height:a.y};
          p2=horizontal?{x:bc.x,y:bc.y>ac.y?b.y:b.y+b.height}:{x:bc.x>ac.x?b.x:b.x+b.width,y:bc.y};}
      }
      put({id:c.id,type:'line',x:round(Math.min(p1.x,p2.x)),y:round(Math.min(p1.y,p2.y)),width:round(Math.max(1,Math.abs(p2.x-p1.x))),height:round(Math.max(1,Math.abs(p2.y-p1.y))),color:colors[c.color??(dir?(Object.hasOwn(colors,'inkSecondary')?'inkSecondary':'inkDeep'):'headingPrimary')],weight:2,arrow:c.arrow??true,...(edgeStyles[c.style]?{dash:edgeStyles[c.style]}:{}),flipH:p2.x<p1.x,flipV:p2.y<p1.y,...(bent&&Math.abs(p2.x-p1.x)>1&&Math.abs(p2.y-p1.y)>1?{route:c.route,lead:horizontal?'horizontal':'vertical',...(turns?{turns}:{})}:{})});
      const record={slide:s.id,id:c.id,from:c.from,to:c.to};
      if(c.label) {
        const st=roles.caption,width=measure.width(c.label,st)+1,height=measure.height(c.label,st,width),mid={x:(p1.x+p2.x)/2,y:(p1.y+p2.y)/2},cb=sl.contentBox;
        const dx=p2.x-p1.x,dy=p2.y-p1.y,diagonal=Math.abs(dx)>1&&Math.abs(dy)>1;let x,y,align='center';
        if(!diagonal) {
          // Straight edge: the label lives in the gap the line crosses, above a horizontal line or beside a vertical one.
          const gap=horizontal?Math.abs(dx):Math.abs(dy),required=horizontal?width:height;
          if(required>gap+.5)fail(`${s.id}/${c.id}`,`label needs ${round(required)}pt but the gap between ${c.from} and ${c.to} is ${round(gap)}pt; put a spacer between them, shorten the label or remove it`);
          x=horizontal?mid.x-width/2:Math.min(mid.x+4,cb.x+cb.width-width);y=horizontal?Math.max(cb.y,mid.y-height-2):mid.y-height/2;if(!horizontal)align='left';
        } else {
          // Slanted edge: push the label off the line along its normal, far enough that no corner touches it, on a side clear of every node.
          const length=Math.hypot(dx,dy),nx=-dy/length,ny=dx/length,reach=(width*Math.abs(nx)+height*Math.abs(ny))/2+4;
          // A container that holds both ends of the arrow is the surface the label sits on, not an obstacle.
          const holds=(r,n)=>r.x<=n.x+.5&&r.y<=n.y+.5&&r.x+r.width>=n.x+n.width-.5&&r.y+r.height>=n.y+n.height-.5;
          const obstacles=[...[...rects.values()].filter(r=>!(holds(r,a)&&holds(r,b)&&r!==a&&r!==b)),...labels];
          const clear=box=>box.x>=cb.x-.5&&box.y>=cb.y-.5&&box.x+box.width<=cb.x+cb.width+.5&&box.y+box.height<=cb.y+cb.height+.5&&!obstacles.some(r=>box.x<r.x+r.width&&r.x<box.x+box.width&&box.y<r.y+r.height&&r.y<box.y+box.height);
          const spot=[1,-1].map(side=>({x:mid.x+side*nx*reach-width/2,y:mid.y+side*ny*reach-height/2,width,height})).sort((a,b)=>a.y-b.y).find(clear);
          if(!spot)fail(`${s.id}/${c.id}`,'no clear space beside this slanted arrow for its label; shorten the label, move the nodes apart or put the words in a node');
          ({x,y}=spot);
        }
        labels.push({x,y,width,height});
        put({id:`${c.id}_label`,type:'text',x:round(x),y:round(y),width:round(width),height:round(height),text:c.label,fontSize:st.size,bold:st.bold,color:colors[st.colorRole],align});
        record.label=`${c.id}_label`;
      }
      structure.connectors.push(record);
    }

    // Provenance is for the presenter and the reviewer, never the slide: it follows the speaker notes.
    const notes=[s.notes,s.provenance!==undefined?`Provenance: ${s.provenance}`:undefined].filter(x=>x!==undefined&&x!=='').join('\n\n');
    scene.slides.push({id:s.id,title:s.title,sources:s.sources,elements,...(s.notes!==undefined||s.provenance!==undefined?{notes}:{}),...(s.intent?{intent:s.intent}:{}),...(s.layoutId?{layoutId:s.layoutId}:{})});
  } catch(error){problems.push(error.message.startsWith(`${s.id}`)?error.message:`${s.id}: ${error.message}`);}
  // Report every slide that does not fit in one pass, so the author fixes them together.
  if(problems.length)throw new Error(problems.length===1?problems[0]:`${problems.length} problems to fix:\n${problems.join('\n')}`);
  // A scene with code names its code font; one without stays as it was.
  if(usedCode)scene.theme={...scene.theme,codeFont:codeFamily(contract)};
  validateScene(scene);
  return {scene,structure,report:{schema:1,brandRevision:contract.revision,measurement:measure.exact?'exact brand font':'estimated; brand font unavailable',...(usedCode?{codeMeasurement:measure.codeExact()?`exact code font (${codeFamily(contract)})`:`estimated; ${codeFamily(contract)} unavailable`}:{}),slides:summary.slides,room}};
}
