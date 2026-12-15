import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, readFileSync, rmSync } from 'node:fs';
import { readFile, writeFile, lstat, realpath, open, rename, link, rm, mkdtemp } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep, join, delimiter } from 'node:path';
import { homedir, hostname, tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { refuse } from './refusals.mjs';
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = value => hash(JSON.stringify(value));
// The same content gives the same digest whatever order its object keys were written in, for values that callers
// write or re-serialise (Python's sort_keys, an agent). Array order still counts.
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' && typeof value.toJSON !== 'function' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const canonicalDigest = value => digest(canonical(value));
// A file that is not JSON is named: the parser only knows a position in some text.
export function parseJson(text, file) {
  try { return JSON.parse(text); } catch (error) { throw new SyntaxError(`${file} is not valid JSON: ${error.message}`); }
}
export const json = async file => parseJson(await readFile(file, 'utf8'), file);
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

// What a stopped command (Ctrl-C, or SIGTERM from a harness that gave up waiting) still has to undo: child processes to
// end, temporary folders to remove, locks to release. The handlers exist only while something is registered. They end the
// children, undo the rest, then let the signal end the process as it would have without them.
const running = new Set(), atStop = new Set(), signals = ['SIGINT', 'SIGTERM'];
let stopping = false;
const listen = () => { for (const signal of signals) if (!process.listeners(signal).includes(stop)) process.prependListener(signal, stop); };
const unlisten = () => { if (!stopping && !running.size && !atStop.size) for (const signal of signals) process.removeListener(signal, stop); };
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  // Another listener, such as the studio's own shutdown, ends the process itself.
  const alone = process.listenerCount(signal) === 1, children = [...running];
  const ended = child => child.exitCode !== null || child.signalCode !== null;
  const gone = Promise.all(children.map(child => ended(child) || new Promise(done => child.once('exit', done))));
  for (const child of children) child.kill('SIGTERM');
  await Promise.race([gone, new Promise(done => setTimeout(done, 2000))]);
  for (const child of children) if (!ended(child)) child.kill('SIGKILL');
  for (const undo of [...atStop].reverse()) try { undo(); } catch { /* The rest is still undone. */ }
  atStop.clear(); running.clear(); stopping = false; unlisten();
  if (alone) process.kill(process.pid, signal);
}
// Registers a synchronous undo; the function returned takes it off again once the work ended by itself.
export function onStop(undo) { atStop.add(undo); listen(); return () => { atStop.delete(undo); unlisten(); }; }
export const removeOnStop = path => onStop(() => rmSync(path, { recursive: true, force: true }));
// A folder in the system's temporary folder, removed by dropTemporary or when the command is stopped.
const temporaries = new Map();
export async function temporaryFolder(prefix) { const dir = await mkdtemp(join(tmpdir(), prefix)); temporaries.set(dir, removeOnStop(dir)); return dir; }
export async function dropTemporary(dir) { await rm(dir, { recursive: true, force: true }); temporaries.get(dir)?.(); temporaries.delete(dir); }

// Where the tools a render needs are installed when the PATH a harness gives its commands leaves them out.
const usual = ['/opt/homebrew/bin', '/usr/local/bin'];
const office = ['/Applications', join(homedir(), 'Applications')].map(dir => join(dir, 'LibreOffice.app/Contents/MacOS'));
const places = { soffice: [...office, ...usual], pdfinfo: usual, pdftoppm: usual, pdftotext: usual, gcloud: [...usual, join(homedir(), 'google-cloud-sdk/bin')] };
const runnable = path => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
// The command to start: as given when PATH has it, else the first usual place that holds it, else as given.
export function toolPath(command, PATH = process.env.PATH ?? '') {
  if (!Object.hasOwn(places, command) || PATH.split(delimiter).some(dir => dir && runnable(join(dir, command)))) return command;
  return places[command].map(dir => join(dir, command)).find(runnable) ?? command;
}

// Child processes. exec is execFile as a promise; every module that spawns a tool shares this one.
const execute = promisify(execFile);
export function exec(command, args, options) {
  if (stopping) throw new Error('This command is being stopped');
  const result = execute(toolPath(command, options?.env?.PATH), args, options), { child } = result, done = () => { running.delete(child); unlisten(); };
  running.add(child); listen(); result.then(done, done);
  return result;
}
// Why a tool failed, in its own words: how it ended, then the last lines it wrote. Node's message only repeats the command.
export function toolFailure(error) {
  if (error.code === undefined && !error.signal && !error.killed) return String(error.message).split('\n')[0];
  const ended = error.killed ? 'stopped after its time limit' : error.signal ? `ended by ${error.signal}` : typeof error.code === 'number' ? `exit code ${error.code}` : error.code;
  const said = `${error.stderr ?? ''}\n${error.stdout ?? ''}`.split('\n').map(line => line.trim()).filter(Boolean).slice(-4).join('; ').slice(-800);
  return `${ended}: ${said || 'it wrote no reason'}`;
}
// A hint for work that a harness's command sandbox often blocks. It follows the real error; it does not replace it.
export const sandboxHint = what => `If this command runs in a sandbox, ${what} may be blocked there: try the same command outside the sandbox`;

// One lock for every record that several commands write. The file names its owner, so a lock left by a process that was
// killed is taken over instead of blocking the project for good. The owner touches the file while it works, so a long
// render is never mistaken for an abandoned one; two minutes without a touch means the owner is gone, even if its process
// number is in use again. A file that names no owner was made by an older version, which left its locks empty: it is
// respected until it is clearly old.
const host = hostname(), abandonedMs = 120_000;
export const processAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
// A stale lock is moved aside under a unique name before it is removed, so a lock another
// process made in the meantime is put back instead of being broken.
async function breakStale(path, seen) {
  const aside = `${path}.${randomUUID()}.stale`;
  try { await rename(path, aside); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const moved = await readFile(aside, 'utf8').catch(() => null);
  if (moved !== seen) await link(aside, path).catch(() => {/* Another live lock is already back in place. */});
  await rm(aside, { force: true });
}
export async function withLock(path, action, { busy, code = 'project-busy', provider, waitMs = 5000, ownerlessMs = 600_000, now = Date.now, sleep = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  const deadline = now() + waitMs, own = JSON.stringify({ pid: process.pid, host, at: Date.now(), id: randomUUID() });
  let lock;
  while (!(lock = await open(path, 'wx', 0o600).catch(error => { if (error.code !== 'EEXIST') throw error; return null; }))) {
    const seen = await readFile(path, 'utf8').catch(() => null), age = await lstat(path).then(x => Date.now() - x.mtimeMs, () => 0);
    let owner = null; try { const value = JSON.parse(seen); if (Number.isInteger(value?.pid)) owner = value; } catch { /* It names no owner. */ }
    if (seen !== null && (owner ? (owner.host ?? host) === host && !processAlive(owner.pid) || age > abandonedMs : age > ownerlessMs)) { await breakStale(path, seen); continue; }
    if (now() > deadline) throw refuse(`${busy}. ${owner ? `Process ${owner.pid} holds ${path}` : `${path} names no owner`}`, { code, provider,
      next: owner ? 'Retry when the other command ends' : `Retry when the other command ends. If none is running, a stopped process left ${path} behind: remove it and retry (it is taken over by itself ${Math.round(ownerlessMs / 60_000) || 1} minutes after it was made)` });
    await sleep(100);
  }
  const held = () => { try { return readFileSync(path, 'utf8') === own; } catch { return false; } };
  const released = onStop(() => { if (held()) rmSync(path, { force: true }); });
  const touch = setInterval(() => { const at = new Date(); lock.utimes(at, at).catch(() => {}); }, 30_000); touch.unref();
  try { await lock.writeFile(own); return await action(); }
  finally { clearInterval(touch); await lock.close(); if (held()) await rm(path, { force: true }); released(); }
}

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
