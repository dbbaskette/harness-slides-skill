// Scene and composition saves use the same data constraints. The grid changes
// cell values, never the table dimensions, chart type or external links.
import {codeSpans, withCodeTicks} from './scene.mjs';

// Saved by someone else since this page loaded: reloading helps, unlike for any other refusal.
export const changed = message => Object.assign(new Error(message), {stale:true});

const kinds = {text:'text',shape:'box',line:'line',table:'table',chart:'chart',image:'picture'};
// What the version list says about a save, in the reader's terms rather than object IDs.
export function editNote(scene, edits) {
  const touched = new Set(), names = [];
  for (const {id,fields} of edits) {
    const i = scene.slides.findIndex(s => s.id === id || s.elements.some(e => e.id === id));
    touched.add(i + 1);
    const e = scene.slides[i]?.elements.find(e => e.id === id);
    names.push(Object.hasOwn(fields,'notes') ? 'notes' : e?.role === 'title' || id.endsWith('_title') ? 'title' : kinds[e?.type] ?? 'object');
  }
  const pages = [...touched].sort((a,b) => a-b);
  return 'Edited ' + (edits.length === 1 ? names[0] : edits.length + ' items') + ' on slide' + (pages.length === 1 ? ' ' : 's ') +
    (pages.length > 4 ? pages.slice(0,3).join(', ') + ' and ' + (pages.length-3) + ' more' : pages.join(', ').replace(/, (\d+)$/,' and $1'));
}

export function batch(data) {
  const edits = data.edits === undefined ? [{id:data.id,fields:data.fields}] : data.edits;
  if (!Array.isArray(edits) || !edits.length || edits.some(edit =>
    typeof edit?.id !== 'string' || !edit.fields || typeof edit.fields !== 'object' ||
    Array.isArray(edit.fields) || !Object.keys(edit.fields).length) ||
    new Set(edits.map(edit => edit.id)).size !== edits.length) throw new Error('Provide one edit per object or slide.');
  return edits;
}

export function dataFields(e) {
  if (e.type === 'table') return {rows:e.rows};
  if (e.type !== 'chart' || e.sheetsChart) return;
  const labels = e.series[0].labels;
  if (!e.series.every(row => row.labels.length === labels.length && row.labels.every((v,i)=>v===labels[i]))) return;
  return {series:e.series.map(({name,values})=>({name,values})), categories:labels, source:e.source, title:e.title ?? '',
    ...(e.chartType !== 'pie' ? {units:e.units ?? ''} : {})};
}

export function validateData(e, data) {
  const base = dataFields(e);
  if (!base || !data || Object.keys(data).some(key => !Object.hasOwn(base,key))) throw new Error('This object has no editable grid.');
  if (e.type === 'table') {
    if (!Array.isArray(data.rows) || data.rows.length !== e.rows.length || data.rows.some((row,i) =>
      !Array.isArray(row) || row.length !== e.rows[i].length || row.some(v => typeof v !== 'string'))) {
      throw new Error('Keep the same number of table rows and columns.');
    }
    return;
  }
  const label = v => typeof v === 'string' && v.trim();
  if (!label(data.source) || (e.chartType !== 'pie' && typeof data.units !== 'string')) throw new Error('Provide a chart source and check the units.');
  if (data.title !== undefined && typeof data.title !== 'string') throw new Error('The chart title is text.');
  if (!Array.isArray(data.categories) || data.categories.length !== base.categories.length || !data.categories.every(label) ||
      !Array.isArray(data.series) || data.series.length !== base.series.length ||
      data.series.some(s => !label(s?.name) || !Array.isArray(s.values) || s.values.length !== base.categories.length || !s.values.every(Number.isFinite))) {
    throw new Error('Each chart needs named series, category labels and one finite number per cell.');
  }
  if (e.chartType === 'pie' && (data.series[0].values.some(v=>v<0) || !data.series[0].values.some(v=>v>0))) throw new Error('Pie values must be nonnegative with a positive total.');
}

export function applySceneEdits(scene, edits) {
  const elements = new Map(scene.slides.flatMap(s => s.elements.map(e=>[e.id,{e,s}])));
  for (const {id,fields} of edits) {
    if (Object.hasOwn(fields,'notes')) {
      const target = scene.slides.find(s=>s.id===id);
      if (!target || typeof fields.notes !== 'string' || Object.keys(fields).length !== 1) throw new Error('Choose a slide to edit its speaker notes.');
      if (scene.mode === 'redesign') throw new Error('A redesign preserves the original notes.');
      if ((target.notes ?? '') !== fields.notes) target.notes = fields.notes;
      continue;
    }
    const {e,s} = elements.get(id) ?? {};
    if (!e) throw new Error('Unknown object');
    if (Object.keys(fields).some(k=>!['text','x','y','width','height','data'].includes(k))) throw new Error('Unsupported edit field');
    const {text,data,...geometry} = fields;
    if (scene.mode === 'redesign' && (data !== undefined || text !== undefined)) throw new Error('A redesign preserves slide content.');
    // Preserve existing table proportions when resizing measured rows or columns.
    for (const [key,sizes] of [['width','columnWidths'],['height','rowHeights']]) {
      if (geometry[key] !== undefined && geometry[key] !== e[key] && e[sizes]) e[sizes] = e[sizes].map(v => v * geometry[key] / e[key]);
    }
    Object.assign(e,geometry);
    if (data !== undefined) {
      validateData(e,data);
      if (e.type === 'table') e.rows = data.rows;
      else {
        e.series = data.series.map(({name,values},i)=>({...e.series[i],name,values,labels:data.categories}));
        e.source = data.source;
        for (const key of ['title','units']) {
          if (data[key]?.trim()) e[key] = data[key];
          else delete e[key];
        }
      }
    }
    if (text === undefined) continue;
    if (typeof text !== 'string' || !['shape','text'].includes(e.type)) throw new Error('Choose a text object.');
    if (text === withCodeTicks(e)) continue;
    const words = codeSpans(text);
    if (words.code.length && e.role === 'title') throw new Error('A title is a plain-English claim. Show code in the slide body.');
    if (e.role === 'title' && s.title === e.text) s.title = words.text;
    e.text = words.text;
    if (words.code.length) e.code = words.code;
    else delete e.code;
  }
}
