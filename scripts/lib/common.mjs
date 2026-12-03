import { createHash } from 'node:crypto';
import { readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = value => hash(JSON.stringify(value));
// The same content gives the same digest whatever order its object keys were written in, for values that callers
// write or re-serialise (Python's sort_keys, an agent). Array order still counts.
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' && typeof value.toJSON !== 'function' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const canonicalDigest = value => digest(canonical(value));
export const json = async file => JSON.parse(await readFile(file, 'utf8'));
export const saveJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
export const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function inside(root, file) {
  const path = resolve(root, file), rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Path must stay inside the workspace');
  return path;
}
export async function regularInside(root, file) {
  const path = inside(root, file), stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Expected a regular workspace file');
  const actual = await realpath(path), base = await realpath(root);
  inside(base, actual);
  return path;
}
// Paths a record keeps. Inside a project, a record names a file relative to its own folder, with '/', so the project can move,
// or be committed and opened elsewhere, and the record names no home folder. A path outside the project, or a record kept
// outside it, stays absolute: a relative path to a place that does not move with the project breaks whichever side moves.
const within=(root,path)=>{const rel=relative(root,path);return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${sep}`);};
export function recordedPath(base,target,project){
  base=resolve(base);target=resolve(target);
  if(!project||!within(resolve(project),base)||!within(resolve(project),target))return target;
  return relative(base,target).split(sep).join('/')||'.';
}
// The file a record names, resolved against the record's folder. An absolute path, as earlier records kept, is returned as it is.
export const recordedLocation=(base,path)=>typeof path==='string'?resolve(base,path):path;

// Child processes. exec is execFile as a promise; every module that spawns a tool shares this one.
export const exec = promisify(execFile);
// A Python helper beside these modules, run without writing bytecode. A failure reads as the helper's own error output,
// or names the doctor when Python itself is missing.
export async function python(helper, args, options, run = exec) {
  try { return await run('python3', ['-B', fileURLToPath(new URL(helper, import.meta.url)), ...args], options); }
  catch (error) { throw new Error(error.code === 'ENOENT' ? 'Python 3.9+ is required. Run harness-slides doctor.' : error.stderr?.trim() || error.message); }
}
// A tool's version answer, asked once per process for each runner, command and arguments. Only an answer is kept:
// a failure (a tool not installed yet) is asked again next time.
const probes = new WeakMap();
export function probe(run, command, args, options) {
  let held = probes.get(run);
  if (!held) probes.set(run, held = new Map());
  const key = JSON.stringify([command, ...args]);
  if (!held.has(key)) {
    const pending = run(command, args, options);
    held.set(key, pending);
    pending.catch(() => { if (held.get(key) === pending) held.delete(key); });
  }
  return held.get(key);
}
// fn over items, at most limit at a time, results in item order. After a failure no new item starts; the calls already
// running settle, and the failure of the earliest item is thrown, as a loop over the items one by one would have thrown it.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length), failures = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length && !failures.length) {
      const index = next++;
      try { results[index] = await fn(items[index], index); }
      catch (error) { failures.push([index, error]); }
    }
  };
  const workers = Math.max(1, Math.floor(Number(limit)) || 1);
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, worker));
  if (failures.length) throw failures.sort((a, b) => a[0] - b[0])[0][1];
  return results;
}
