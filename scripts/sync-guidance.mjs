#!/usr/bin/env node
// Refresh instructions only. All executable operations use the installed runtime.
// A task keeps its guidance snapshot, never a runtime: start and resume both return the runtime installed now.
import { readFile, writeFile, mkdir, rename, rm, lstat, readdir, realpath, open } from 'node:fs/promises';
import { resolve, join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { stableRuntime } from './lib/runtime-address.mjs';
import { exec, hash as sha } from './lib/common.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const sources = {
  'harness-slides': { skill: 'harness-slides', repository: 'https://github.com/dbbaskette/harness-slides-skill.git' },
  'harness-research-skill': { skill: 'harness-research', repository: 'https://github.com/dbbaskette/harness-research-skill.git' },
};
const revisionPattern = /^[a-f0-9]{40,64}$/;
const taskPattern = /^[a-f0-9]{32}$/;
const allowed = name => name === 'SKILL.md' || /^(references|upstream)\/[\w./ -]+\.(md|json|toml|txt|yaml|yml)$/.test(name);
const validPath = name => typeof name === 'string' && !name.startsWith('/') && !name.split('/').includes('..') && !name.includes('\\');
async function settings(runtime) {
  runtime = await realpath(runtime);
  const pkg = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8')), config = sources[pkg.name];
  if (!config) throw new Error('Unrecognized installed skill runtime.');
  // runtime is where this code is; address is what callers are given, which stays valid when an update replaces the code.
  return { ...config, packageName: pkg.name, version: pkg.version, runtime, address: await stableRuntime(runtime) };
}
async function directory(path) {
  const parent = dirname(path);
  if (parent !== path) await directory(parent);
  try { const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe guidance directory: ${path}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; await mkdir(path, { mode: 0o700 }); }
}
async function file(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Expected a regular guidance file: ${path}`);
  return readFile(path);
}
async function cacheFor(project, config, create = false) {
  const base = await realpath(resolve(project));
  if (base === config.runtime || base.startsWith(config.runtime + sep)) throw new Error('Keep guidance and work outside the installed skill.');
  const cache = join(base, '.' + config.skill, 'guidance');
  if (create) await directory(cache);
  else {
    for (const path of [join(base, '.' + config.skill), cache]) {
      const stat = await lstat(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe guidance cache.');
    }
  }
  return cache;
}
// Belt and braces: the repository is created fresh by start, so its own config is already this helper's.
const pinned = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'protocol.allow=never', 'protocol.https.allow=always', 'protocol.file.allow=always'].flatMap(setting => ['-c', setting]);
async function git(repository, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  try {
    return (await exec('git', ['--git-dir=' + repository, '--no-replace-objects', ...pinned, ...args], { env, timeout: 45000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' })).stdout;
  } catch { throw new Error('Guidance fetch failed. Check Git and network access; existing work can resume its saved task.'); }
}
function version(value) {
  if (!/^\d+\.\d+\.\d+$/.test(value)) throw new Error('Invalid guidance/runtime version.');
  return value.split('.').map(Number);
}
function newer(required, actual) {
  const a = version(required), b = version(actual);
  return a.some((n, i) => n > b[i] && a.slice(0, i).every((v, j) => v === b[j]));
}
const refusal = (required, actual, detail = '', subject = 'Current guidance') => new Error(`${subject} needs a newer installed runtime: requires ${required} or newer; installed ${actual}. Update with this skill’s trusted installer.${detail}`);
async function runtimeHashes(runtime) {
  const hashes = {};
  async function walk(name) {
    const path = join(runtime, name), stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error('Installed runtime contains a symlink.');
    if (stat.isDirectory()) { for (const item of (await readdir(path)).sort()) await walk(name + '/' + item); }
    else if (stat.isFile()) hashes[name] = sha(await readFile(path));
    else throw new Error('Unsupported installed runtime member.');
  }
  await walk('scripts'); await walk('package.json'); await walk('package-lock.json');
  return hashes;
}
async function blob(repository, id, size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > 1024 * 1024) throw new Error('Guidance file exceeds size limit.');
  const bytes = await git(repository, 'cat-file', 'blob', id);
  if (bytes.length !== size) throw new Error('Guidance blob size mismatch.');
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return bytes;
}
async function tree(repository, commit) {
  return (await git(repository, 'ls-tree', '-r', '-l', '-z', commit)).toString('utf8').split('\0').filter(Boolean).map(line => {
    const [meta, name] = line.split('\t'), [mode, type, id, size] = meta.trim().split(/\s+/);
    return { mode, type, id, size: Number(size), name };
  });
}
async function required(repository, listing, config) {
  const metadata = listing.find(item => item.name === 'guidance/manifest.json') ?? listing.find(item => item.name === 'package.json');
  if (!metadata || metadata.mode !== '100644' || metadata.type !== 'blob') throw new Error('Guidance compatibility metadata is missing.');
  const manifest = JSON.parse(await blob(repository, metadata.id, metadata.size));
  if (metadata.name === 'guidance/manifest.json') {
    if (manifest.schema !== 1 || manifest.skill !== config.skill || manifest.entry !== 'SKILL.md') throw new Error('Unsupported guidance contract.');
    return manifest.minimumRuntime;
  }
  if (manifest.name !== config.packageName) throw new Error('Unrecognized guidance package.');
  return manifest.version;
}
// The index is data from the fetched commit, trusted for nothing but naming a commit. That commit is used only once
// it is shown to be an ancestor of the fetched one, so on the trusted main, and to suit this runtime. Otherwise refuse.
async function lastCompatible(repository, source, commit, listing, config, needs) {
  const item = listing.find(item => item.name === 'guidance/compatibility.json');
  if (!item) throw refusal(needs, config.version);
  const invalid = refusal(needs, config.version, ' Older guidance was not used: the compatibility index is invalid.');
  let entries, best;
  try {
    if (item.mode !== '100644' || item.type !== 'blob') throw invalid;
    const index = JSON.parse(await blob(repository, item.id, item.size)), map = index?.lastCompatible;
    if (index?.schema !== 1 || index.skill !== config.skill || !map || typeof map !== 'object' || Array.isArray(map)) throw invalid;
    entries = Object.entries(map);
    if (entries.length > 500 || entries.some(([minimum, revision]) => version(minimum).join('.') !== minimum || typeof revision !== 'string' || !revisionPattern.test(revision))) throw invalid;
  } catch { throw invalid; }
  for (const entry of entries) if (!newer(entry[0], config.version) && (!best || newer(entry[0], best[0]))) best = entry;
  if (!best) throw refusal(needs, config.version);
  // Ancestry needs main's history, which the first fetch left out. Never fetch the named commit by ID: a host may serve commits that were never on main.
  if ((await git(repository, 'rev-parse', '--is-shallow-repository')).toString().trim() === 'true') await git(repository, 'fetch', '--quiet', '--no-tags', '--unshallow', source, 'refs/heads/main');
  try {
    await git(repository, 'merge-base', '--is-ancestor', best[1], commit);
    const older = await tree(repository, best[1]);
    const minimum = await required(repository, older, config);
    if (newer(minimum, config.version)) throw invalid;
    return { commit: best[1], listing: older, minimum };
  } catch { throw invalid; }
}
// A guidance folder that ships with an offline installation, instead of public main: the same allowlisted files, the
// same size and compatibility limits, and the commit it was built from as the revision. No Git or network is used.
// The folder holds SKILL.md, references/, guidance/manifest.json and guidance-source.json ({schema, skill, revision}).
async function localGuidance(dir, config) {
  const base = await realpath(resolve(dir));
  if (!(await lstat(base)).isDirectory()) throw new Error('Bundled guidance must be a folder.');
  const record = JSON.parse(await file(join(base, 'guidance-source.json')));
  if (record?.schema !== 1 || record.skill !== config.skill || typeof record.revision !== 'string' || !revisionPattern.test(record.revision)) throw new Error('Invalid bundled guidance source record.');
  const manifest = JSON.parse(await file(join(base, 'guidance', 'manifest.json')));
  if (manifest?.schema !== 1 || manifest.skill !== config.skill || manifest.entry !== 'SKILL.md') throw new Error('Unsupported guidance contract.');
  if (typeof manifest.minimumRuntime !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.minimumRuntime)) throw new Error('Invalid bundled guidance manifest: minimumRuntime must be a version like 1.2.3.');
  const listing = [];
  async function walk(name) {
    const path = join(base, name), stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error('Bundled guidance must contain regular files only.');
    if (stat.isDirectory()) { for (const item of (await readdir(path)).sort()) { await walk(name + '/' + item); if (listing.length > 500) return; } }
    else if (stat.isFile() && allowed(name)) {
      if (stat.size > 1024 * 1024) throw new Error('Guidance file exceeds size limit.');
      listing.push({ name, mode: stat.mode & 0o111 ? '100755' : '100644', type: 'blob', size: stat.size, read: async () => { const bytes = await file(path); if (bytes.length !== stat.size) throw new Error('Guidance file changed while it was read.'); new TextDecoder('utf-8', { fatal: true }).decode(bytes); return bytes; } });
    }
  }
  // Only what the allowlist can select is read: the entry and the two instruction folders.
  for (const top of ['SKILL.md', 'references', 'upstream']) {
    try { await lstat(join(base, top)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    await walk(top);
  }
  return { commit: record.revision, listing, needs: manifest.minimumRuntime };
}
// An offline installation (the macOS bundle) carries its guidance inside the runtime, in bundled-guidance/ with its
// guidance-source.json. A start that names no folder, source or revision then uses it, so callers that only pass a
// project (Harness Brand's guidance command) work offline too. A repository runtime has no such folder; a folder whose
// record is not a schema 1 record for this skill is not taken as one, and start fetches as usual.
async function shippedGuidance(runtime, config) {
  const dir = join(runtime, 'bundled-guidance');
  try {
    const record = JSON.parse(await file(join(dir, 'guidance-source.json')));
    return record?.schema === 1 && record.skill === config.skill ? dir : undefined;
  } catch { return undefined; }
}
export async function start({ project, runtime = root, source, revision, fromDir } = {}) {
  const config = await settings(runtime), cache = await cacheFor(project, config, true);
  if (fromDir !== undefined && (revision !== undefined || source !== undefined)) throw new Error('Bundled guidance takes no revision or source.');
  if (fromDir === undefined && source === undefined && revision === undefined) fromDir = await shippedGuidance(config.runtime, config);
  const lock = await open(join(cache, '.sync-lock'), 'wx', 0o600).catch(error => { if (error.code === 'EEXIST') throw new Error('Another guidance refresh is running; retry after it finishes.'); throw error; });
  let stage;
  try {
    let commit, listing, needs, behind, minimum;
    if (fromDir !== undefined) {
      ({ commit, listing, needs } = await localGuidance(fromDir, config));
      behind = false; minimum = needs;
      if (newer(needs, config.version)) throw refusal(needs, config.version, ' The bundled guidance and runtime do not match; reinstall the bundle.', 'Bundled guidance');
    } else {
    // The project may have arrived with this repository, and git trusts far more of one than its config: hooks,
    // alternates, replacement refs, grafts, commit-graphs, commondir. So it is never reused; each start rebuilds it.
    const repository = join(cache, 'repository.git');
    try { const stat = await lstat(repository); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe guidance repository.'); await rm(repository, { recursive: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await mkdir(repository, { mode: 0o700 }); await git(repository, 'init', '--quiet', '--bare', '--template=', '--initial-branch=main');
    if (revision !== undefined && !revisionPattern.test(revision)) throw new Error('Invalid saved guidance revision.');
    // source is a library-only seam for local disposable test repositories.
    const trustedSource = source ?? config.repository;
    const shallow = (await git(repository, 'rev-parse', '--is-shallow-repository')).toString().trim() === 'true';
    await git(repository, 'fetch', '--quiet', '--no-tags', ...(revision ? (shallow ? ['--unshallow'] : []) : ['--depth=1']), trustedSource, 'refs/heads/main');
    commit = (await git(repository, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}')).toString().trim();
    if (revision) { await git(repository, 'merge-base', '--is-ancestor', revision, commit); commit = revision; }
    if (!revisionPattern.test(commit)) throw new Error('Invalid guidance revision.');
    listing = await tree(repository, commit);
    needs = await required(repository, listing, config); behind = newer(needs, config.version);
    if (behind && revision) throw refusal(needs, config.version);
    minimum = needs;
    if (behind) ({ commit, listing, minimum } = await lastCompatible(repository, trustedSource, commit, listing, config, needs));
    for (const item of listing) item.read = () => blob(repository, item.id, item.size);
    }
    const selected = listing.filter(item => allowed(item.name));
    if (!selected.some(item => item.name === 'SKILL.md') || selected.length > 500 || selected.reduce((n, item) => n + item.size, 0) > 8 * 1024 * 1024) throw new Error('Guidance inventory is missing or too large.');
    const task = randomUUID().replaceAll('-', '');
    await directory(join(cache, 'tasks'));
    stage = join(cache, 'tasks', '.' + task); await mkdir(stage, { mode: 0o700 });
    const hashes = {};
    for (const item of selected) {
      if (!validPath(item.name) || item.mode !== '100644' || item.type !== 'blob') throw new Error('Guidance must contain regular non-executable files only.');
      const bytes = await item.read(), path = join(stage, item.name);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 }); await writeFile(path, bytes, { flag: 'wx', mode: 0o400 });
      hashes[item.name] = sha(bytes);
    }
    // The pin binds the instructions. runtimeVersion only records what the work started on; minimumRuntime is what these
    // instructions need, checked again on resume in case an older runtime is installed by then.
    const pin = { schema: 1, skill: config.skill, repository: config.repository, revision: commit, task, createdAt: new Date().toISOString(), runtimeVersion: config.version, minimumRuntime: minimum, files: hashes, ...(fromDir !== undefined ? { origin: 'bundled' } : {}) };
    await writeFile(join(stage, 'pin.json'), JSON.stringify(pin, null, 2) + '\n', { flag: 'wx', mode: 0o400 });
    const snapshot = join(cache, 'tasks', task); await rename(stage, snapshot); stage = null;
    const result = { freshness: fromDir !== undefined ? 'bundled' : behind ? 'last-compatible' : 'current-at-start', revision: commit, task, guidance: join(snapshot, 'SKILL.md'), runtime: config.address, runtimeVersion: config.version, runtimeDigest: sha(JSON.stringify(await runtimeHashes(config.runtime))) };
    return behind ? { ...result, currentMinimumRuntime: needs, notice: `Using older guidance: the installed runtime is ${config.version} and current guidance needs ${needs} or newer. Update with this skill’s trusted installer to use current guidance.` } : result;
  } finally { if (stage) await rm(stage, { recursive: true, force: true }); await lock.close(); await rm(join(cache, '.sync-lock')); }
}
export async function resume({ project, task, runtime = root, cached = false } = {}) {
  const config = await settings(runtime);
  if (!taskPattern.test(task)) throw new Error('Invalid saved task ID.');
  const cache = await cacheFor(project, config), tasks = join(cache, 'tasks'), snapshot = join(tasks, task);
  for (const path of [tasks, snapshot]) { const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe saved guidance directory.'); }
  const pin = JSON.parse(await file(join(snapshot, 'pin.json')));
  if (pin.schema !== 1 || pin.task !== task || pin.skill !== config.skill || pin.repository !== config.repository || !revisionPattern.test(pin.revision) || !pin.files?.['SKILL.md']) throw new Error('Invalid saved guidance pin.');
  for (const [name, digest] of Object.entries(pin.files)) {
    if (!validPath(name) || !allowed(name)) throw new Error('Invalid saved guidance path.');
    let parent = dirname(join(snapshot, name));
    while (parent !== snapshot) { const stat = await lstat(parent); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe saved guidance path.'); parent = dirname(parent); }
    if (sha(await file(join(snapshot, name))) !== digest) throw new Error('Saved guidance changed; reopen an intact task or start new work.');
  }
  // Earlier versions also pinned the runtime folder and a hash of every file in it. Those fields are ignored: the work
  // continues on whatever is installed now. Only instructions that need more than the installed runtime are refused.
  if (pin.minimumRuntime !== undefined) {
    if (typeof pin.minimumRuntime !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.minimumRuntime)) throw new Error('Invalid saved guidance pin.');
    if (newer(pin.minimumRuntime, config.version)) throw refusal(pin.minimumRuntime, config.version, '', 'Saved guidance');
  }
  const result = { freshness: cached ? 'cached-by-choice' : 'pinned', revision: pin.revision, task, guidance: join(snapshot, 'SKILL.md'), runtime: config.address, runtimeVersion: config.version, runtimeDigest: sha(JSON.stringify(await runtimeHashes(config.runtime))) };
  const started = typeof pin.runtimeVersion === 'string' && /^\d+\.\d+\.\d+$/.test(pin.runtimeVersion) ? pin.runtimeVersion : null;
  return started && started !== config.version ? { ...result, startedRuntimeVersion: started, notice: `This work started on runtime ${started} and continues on the installed ${config.version}, with its saved instructions.` } : result;
}
async function main() {
  const { values, positionals } = parseArgs({ options: { project: { type: 'string' }, task: { type: 'string' }, revision: { type: 'string' }, 'from-dir': { type: 'string' }, help: { type: 'boolean' } }, allowPositionals: true });
  const [action, ...extra] = positionals;
  if (values.help || !action) { console.log('Usage: node scripts/sync-guidance.mjs start|resume|cached|pin --project DIR [--task ID] [--revision COMMIT] [--from-dir DIR]\nstart --from-dir DIR snapshots bundled guidance from a local folder, offline, instead of fetching public main.\nA runtime that carries bundled-guidance/ (the macOS bundle) uses it for start when no folder or revision is given.\nOnly guidance refreshes. Executable helpers stay in the installed runtime; every action returns the one installed now.'); return; }
  if (extra.length || !values.project || !['start', 'resume', 'cached', 'pin'].includes(action)) throw new Error('Choose an action and --project DIR.');
  if (values['from-dir'] !== undefined && action !== 'start') throw new Error('Invalid guidance action options.');
  if ((action === 'start' && (values.task || values.revision)) || (action === 'pin' && (!values.revision || values.task)) || (['resume', 'cached'].includes(action) && (!values.task || values.revision))) throw new Error('Invalid guidance action options.');
  const result = ['start', 'pin'].includes(action) ? await start({ project: values.project, revision: values.revision, ...(values['from-dir'] !== undefined ? { fromDir: values['from-dir'] } : {}) }) : await resume({ project: values.project, task: values.task, cached: action === 'cached' });
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(resolve(process.argv[1]))).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
