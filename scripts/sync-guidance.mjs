#!/usr/bin/env node
// Refresh instructions only. All executable operations use the installed runtime.
// Start and resume check for current guidance. The task ID survives guidance and runtime updates.
import { readFile, writeFile, mkdir, rename, rm, lstat, readdir, realpath } from 'node:fs/promises';
import { resolve, join, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { stableRuntime } from './lib/runtime-address.mjs';
import { exec, hash as sha, removeOnStop, withLock } from './lib/common.mjs';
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
// Belt and braces: the repository is created fresh for each check, so its own config is already this helper's.
const gitOptions = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'protocol.allow=never', 'protocol.https.allow=always', 'protocol.file.allow=always'].flatMap(setting => ['-c', setting]);
const git = (repository, ...args) => runGit(repository, args);
async function runGit(repository, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  try {
    const processResult = exec('git', ['--git-dir=' + repository, '--no-replace-objects', ...gitOptions, ...args], { env, timeout: 45000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' });
    if (input !== undefined) {
      const stream = processResult.child.stdin;
      // A child that exits early can close stdin. Its exit and output are checked below.
      stream.on('error', () => {});
      stream.end(input);
    }
    return (await processResult).stdout;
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
function checkSize(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > 1024 * 1024) throw new Error('Guidance file exceeds size limit.');
}
const utf8 = new TextDecoder('utf-8', { fatal: true });
async function blob(repository, id, size) {
  checkSize(size);
  const bytes = await git(repository, 'cat-file', 'blob', id);
  if (bytes.length !== size) throw new Error('Guidance blob size mismatch.');
  utf8.decode(bytes);
  return bytes;
}
// One process for the allowlisted files. Frame by byte count, never by newlines
// inside a blob. Check every response against the trusted tree before writing.
async function readBlobs(repository, selected) {
  const input = selected.map(({id}) => id + '\n').join('');
  const data = await runGit(repository, ['cat-file', '--batch'], input);
  let offset = 0;
  for (const item of selected) {
    const header = Buffer.from(item.id + ' blob ' + item.size + '\n');
    if (!data.subarray(offset, offset + header.length).equals(header)) throw new Error('Unexpected guidance blob.');
    offset += header.length;
    const bytes = data.subarray(offset, offset + item.size);
    offset += item.size;
    if (data[offset++] !== 10) throw new Error('Guidance blob size mismatch.');
    utf8.decode(bytes);
    item.read = () => bytes;
  }
  if (offset !== data.length) throw new Error('Unexpected guidance data.');
}
async function tree(repository, commit) {
  return (await git(repository, 'ls-tree', '-r', '-l', '-z', commit)).toString('utf8').split('\0').filter(Boolean).map(line => {
    const [meta, name] = line.split('\t'), [mode, type, id, size] = meta.trim().split(/\s+/);
    return { mode, type, id, size: Number(size), name };
  });
}
async function compatibility(repository, listing, config) {
  const metadata = listing.find(item => item.name === 'guidance/manifest.json') ?? listing.find(item => item.name === 'package.json');
  if (!metadata || metadata.mode !== '100644' || metadata.type !== 'blob') throw new Error('Guidance compatibility metadata is missing.');
  const manifest = JSON.parse(await blob(repository, metadata.id, metadata.size));
  if (metadata.name === 'guidance/manifest.json') {
    if (manifest.schema !== 1 || manifest.skill !== config.skill || manifest.entry !== 'SKILL.md') throw new Error('Unsupported guidance contract.');
    return { minimum: manifest.minimumRuntime, latest: manifest.version };
  }
  if (manifest.name !== config.packageName) throw new Error('Unrecognized guidance package.');
  return { minimum: manifest.version, latest: manifest.version };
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
    const { minimum } = await compatibility(repository, older, config);
    if (newer(minimum, config.version)) throw invalid;
    return { commit: best[1], listing: older, minimum };
  } catch { throw invalid; }
}
// A guidance folder that ships with an offline installation, instead of public main: the same allowlisted files, the
// same size and compatibility limits, and the commit it was built from as the revision. No Git or network is used.
// The folder holds SKILL.md, references/, guidance/manifest.json and guidance-source.json ({schema, skill, revision}).
async function localGuidance(dir, config, revision) {
  const base = await realpath(resolve(dir));
  if (!(await lstat(base)).isDirectory()) throw new Error('Bundled guidance must be a folder.');
  if (revision === undefined) {
    const record = JSON.parse(await file(join(base, 'guidance-source.json')));
    if (record?.schema !== 1 || record.skill !== config.skill || typeof record.revision !== 'string' || !revisionPattern.test(record.revision)) throw new Error('Invalid bundled guidance source record.');
    revision = record.revision;
  }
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
  return { commit: revision, listing, needs: manifest.minimumRuntime };
}
// A first start without a network: the guidance this runtime was installed with. An installed SKILL.md is the bootstrap,
// so the installer keeps the full one in guidance/. No commit is known for it; its revision is the digest of its files,
// and the next resume with a network replaces it with main's.
async function installedGuidance(runtime, config) {
  const entry = join(runtime, 'guidance', 'SKILL.md');
  if (!await lstat(entry).then(stat => stat.isFile(), () => false)) return null;
  const local = await localGuidance(runtime, config, ''), files = {};
  const skill = await file(entry), item = local.listing.find(x => x.name === 'SKILL.md');
  Object.assign(item, { size: skill.length, read: async () => skill });
  for (const each of local.listing) files[each.name] = sha(await each.read());
  return { ...local, commit: sha(JSON.stringify(files)), minimum: local.needs, latest: undefined, behind: false, offline: true };
}
// An offline installation (the macOS bundle) carries its guidance inside the runtime, in bundled-guidance/ with its
// guidance-source.json. A start that names no folder or source then uses it, so callers that only pass a
// project (Harness Brand's guidance command) work offline too. A repository runtime has no such folder; a folder whose
// record is not a schema 1 record for this skill is not taken as one, and start fetches as usual.
async function shippedGuidance(runtime, config) {
  const dir = join(runtime, 'bundled-guidance');
  try {
    const record = JSON.parse(await file(join(dir, 'guidance-source.json')));
    return record?.schema === 1 && record.skill === config.skill ? dir : undefined;
  } catch { return undefined; }
}
const id = () => randomUUID().replaceAll('-', '');
async function checkDirectory(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe saved guidance directory.');
}
async function savedGuidance(tasks, task, config) {
  const folder = join(tasks, task);
  await checkDirectory(tasks);
  await checkDirectory(folder);
  // Old tasks have their first snapshot directly in the task folder. Later snapshots
  // become visible only when a complete replacement is ready.
  let snapshot = folder;
  const pointer = await file(join(folder, 'latest')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (pointer) {
    const name = pointer.toString();
    if (!taskPattern.test(name)) throw new Error('Invalid saved guidance pointer.');
    snapshot = join(folder, name);
    await checkDirectory(snapshot);
  }
  const pin = JSON.parse(await file(join(snapshot, 'pin.json')));
  if (pin.schema !== 1 || pin.task !== task || pin.skill !== config.skill || pin.repository !== config.repository || !revisionPattern.test(pin.revision) || !pin.files?.['SKILL.md']) throw new Error('Invalid saved guidance pin.');
  if (pin.minimumRuntime !== undefined && (typeof pin.minimumRuntime !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.minimumRuntime))) throw new Error('Invalid saved guidance pin.');
  const objects = new Map();
  for (const [name, digest] of Object.entries(pin.files)) {
    if (!validPath(name) || !allowed(name)) throw new Error('Invalid saved guidance path.');
    let parent = dirname(join(snapshot, name));
    while (parent !== snapshot) { await checkDirectory(parent); parent = dirname(parent); }
    const bytes = await file(join(snapshot, name));
    if (sha(bytes) !== digest) throw new Error('Saved guidance changed; reopen an intact task or start new work.');
    // Compare local bytes directly with the trusted tree before reusing a snapshot.
    objects.set(name, createHash(pin.revision.length === 40 ? 'sha1' : 'sha256').update('blob ' + bytes.length + '\0').update(bytes).digest('hex'));
  }
  return { pin, snapshot, objects };
}
async function writeSnapshot(tasks, task, saved, selected, record) {
  const parent = saved ? join(tasks, task) : tasks;
  const name = saved ? id() : task;
  const stage = join(parent, '.' + name), snapshot = join(parent, name);
  await mkdir(stage, { mode: 0o700 });
  const kept = removeOnStop(stage);
  try {
    const files = {};
    for (const item of selected) {
      const bytes = await item.read(), path = join(stage, item.name);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, bytes, { flag: 'wx', mode: 0o400 });
      files[item.name] = sha(bytes);
    }
    await writeFile(join(stage, 'pin.json'), JSON.stringify({ ...record, files }, null, 2) + '\n', { flag: 'wx', mode: 0o400 });
    await rename(stage, snapshot);
    if (saved) {
      await writeFile(stage, name, { flag: 'wx', mode: 0o600 });
      await rename(stage, join(parent, 'latest'));
    }
    return snapshot;
  } finally {
    await rm(stage, { recursive: true, force: true }); kept();
  }
}

async function onlineGuidance(cache, config, source, saved) {
  // Never reuse a project's Git config, hooks, alternates, replacement refs or grafts.
  const repository = join(cache, 'repository.git');
  try {
    const stat = await lstat(repository);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe guidance repository.');
    await rm(repository, { recursive: true });
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(repository, { mode: 0o700 });
  try {
    await git(repository, 'init', '--quiet', '--bare', '--template=', '--initial-branch=main');
    await git(repository, 'fetch', '--quiet', '--no-tags', '--depth=1', source, 'refs/heads/main');
  } catch (error) {
    const installed = saved ? null : await installedGuidance(config.runtime, config);
    if (saved || installed) return installed;
    throw error;
  }
  // Invalid or incompatible remote instructions must never be treated as an outage.
  let commit = (await git(repository, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}')).toString().trim();
  if (!revisionPattern.test(commit)) throw new Error('Invalid guidance revision.');
  let listing = await tree(repository, commit);
  const { minimum: needs, latest } = await compatibility(repository, listing, config);
  let minimum = needs;
  const behind = newer(needs, config.version);
  if (behind) ({ commit, listing, minimum } = await lastCompatible(repository, source, commit, listing, config, needs));
  return { commit, listing, minimum, needs, behind, latest, repository };
}

async function sync({ project, runtime = root, source, fromDir, task, cached = false }) {
  const config = await settings(runtime), cache = await cacheFor(project, config, !task);
  const tasks = join(cache, 'tasks');
  const refresh = async () => {
    const saved = task && await savedGuidance(tasks, task, config);
    const started = saved?.pin.runtimeVersion;
    const runtimeVersion = typeof started === 'string' && /^\d+\.\d+\.\d+$/.test(started) ? started : config.version;
    const result = { task: task ?? id(), runtime: config.address, runtimeVersion: config.version,
      runtimeDigest: sha(JSON.stringify(await runtimeHashes(config.runtime))) };
    const notices = [];
    if (runtimeVersion !== config.version) {
      result.startedRuntimeVersion = runtimeVersion;
      notices.push(`This work started on runtime ${runtimeVersion} and continues on the installed ${config.version}.`);
    }
    let next;
    if (!cached) {
      if (fromDir === undefined && source === undefined) fromDir = await shippedGuidance(config.runtime, config);
      if (fromDir !== undefined) {
        next = await localGuidance(fromDir, config);
        next.minimum = next.needs;
        if (newer(next.needs, config.version)) throw refusal(next.needs, config.version, ' The bundled guidance and runtime do not match; reinstall the bundle.', 'Bundled guidance');
      } else if (saved?.pin.origin !== 'bundled' || source !== undefined) {
        // Only library tests inject a source. Never trust a repository named by the project.
        next = await onlineGuidance(cache, config, source ?? config.repository, saved);
      }
    }
    let snapshot = saved?.snapshot;
    if (!next) {
      const { minimumRuntime, revision } = saved.pin;
      if (minimumRuntime && newer(minimumRuntime, config.version)) throw refusal(minimumRuntime, config.version, '', 'Saved guidance');
      result.revision = revision;
      result.freshness = cached ? 'cached-by-choice' : 'offline';
      if (!cached) notices.push('Could not check for newer guidance. Using the last verified snapshot.');
    } else {
      const { commit, listing, minimum, needs, behind, latest } = next;
      const selected = listing.filter(item => allowed(item.name));
      if (!selected.some(item => item.name === 'SKILL.md') || selected.length > 500 || selected.reduce((n, item) => n + item.size, 0) > 8 * 1024 * 1024) throw new Error('Guidance inventory is missing or too large.');
      for (const item of selected) {
        checkSize(item.size);
        if (!validPath(item.name) || item.mode !== '100644' || item.type !== 'blob') throw new Error('Guidance must contain regular non-executable files only.');
      }
      const bundled = fromDir !== undefined, local = bundled || next.offline;
      result.revision = commit;
      result.freshness = next.offline ? 'offline' : bundled ? 'bundled' : behind ? 'last-compatible' : saved ? 'current-at-resume' : 'current-at-start';
      if (next.offline) notices.push('Could not check for newer guidance. Using the guidance installed with this runtime.');
      if (behind) {
        result.currentMinimumRuntime = needs;
        notices.push(`Using older guidance: the installed runtime is ${config.version} and current guidance needs ${needs} or newer. Update with this skill’s trusted installer to use current guidance.`);
      } else if (latest && newer(latest, config.version)) {
        result.latestRuntimeVersion = latest;
        notices.push(`Runtime ${latest} is available on main. Use the trusted installer to update from ${config.version}.`);
      }
      if (saved?.pin.revision === commit && bundled === (saved.pin.origin === 'bundled')) {
        const mismatch = new Error('Saved guidance differs from the checked revision.');
        if (selected.length !== saved.objects.size) throw mismatch;
        for (const item of selected) {
          if (bundled ? sha(await item.read()) !== saved.pin.files[item.name] : saved.objects.get(item.name) !== item.id) throw mismatch;
        }
      } else {
        if (!local) await readBlobs(next.repository, selected);
        await directory(tasks);
        snapshot = await writeSnapshot(tasks, result.task, saved, selected, {
          schema: 1, skill: config.skill, repository: config.repository, revision: commit, task: result.task,
          createdAt: new Date().toISOString(), runtimeVersion, minimumRuntime: minimum, ...(bundled ? { origin: 'bundled' } : {})
        });
        if (saved) notices.push('Guidance changed. Recheck affected reviews.');
      }
    }
    result.guidance = join(snapshot, 'SKILL.md');
    if (notices.length) result.notice = notices.join(' ');
    return result;
  };
  return cached ? refresh() : withLock(join(cache, '.sync-lock'), refresh, { busy: 'Another guidance refresh is running; retry after it finishes' });
}

export async function start({ project, runtime, source, revision, fromDir } = {}) {
  if (fromDir !== undefined && (revision !== undefined || source !== undefined)) throw new Error('Bundled guidance takes no revision or source.');
  if (revision !== undefined) throw new Error('Guidance follows main. Remove the revision option.');
  return sync({ project, runtime, source, fromDir });
}
export async function resume({ project, task, runtime, cached, source } = {}) {
  if (typeof task !== 'string' || !taskPattern.test(task)) throw new Error('Invalid saved task ID.');
  return sync({ project, task, runtime, cached, source });
}
async function main() {
  const { values, positionals } = parseArgs({ options: { project: { type: 'string' }, task: { type: 'string' }, 'from-dir': { type: 'string' }, help: { type: 'boolean' } }, allowPositionals: true });
  const [action, ...extra] = positionals;
  if (values.help || !action) {
    console.log('Usage: node scripts/sync-guidance.mjs start|resume|cached --project DIR [--task ID] [--from-dir DIR]\nstart and resume check main for compatible guidance. Without a network, start uses the guidance installed with this runtime and resume the last verified snapshot. Offline bundles use their installed guidance.\ncached reads the last verified snapshot without checking for updates. Executable helpers always stay local.');
    return;
  }
  if (extra.length || !values.project || !['start', 'resume', 'cached'].includes(action)) throw new Error('Choose an action and --project DIR.');
  if (action === 'start' ? values.task : !values.task || values['from-dir'] !== undefined) throw new Error('Invalid guidance action options.');
  const result = action === 'start' ? await start({ project: values.project, fromDir: values['from-dir'] }) : await resume({ project: values.project, task: values.task, cached: action === 'cached' });
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(resolve(process.argv[1]))).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
