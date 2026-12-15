import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink, realpath, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { install } from '../scripts/install.mjs';
import { start, resume } from '../scripts/sync-guidance.mjs';
const exec = promisify(execFile), pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url))), skill = pkg.name === 'harness-slides' ? 'harness-slides' : 'harness-research';
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'harness-guidance-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, 'source'), runtime = join(dir, 'runtime'), project = join(dir, 'content');
  for (const path of [source, runtime, project, join(source, 'references'), join(source, 'guidance'), join(source, 'scripts'), join(runtime, 'scripts')]) await mkdir(path, { recursive: true });
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ name: pkg.name, version: '0.2.0' }));
  await writeFile(join(runtime, 'package-lock.json'), '{}'); await writeFile(join(runtime, 'scripts/helper.mjs'), "throw new Error('Never execute fetched helpers');");
  await writeFile(join(source, 'SKILL.md'), `---\nname: ${skill}\n---\nFirst guidance\n`);
  await writeFile(join(source, 'references/design.md'), 'First reference');
  await writeFile(join(source, 'scripts/helper.mjs'), "throw new Error('Remote helper must not execute');");
  await writeFile(join(source, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '0.2.0' }));
  await exec('git', ['init', '-q', '--initial-branch=main', source]);
  const commit = async () => { await exec('git', ['-C', source, 'add', '.']); await exec('git', ['-C', source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture update']); return (await exec('git', ['-C', source, 'rev-parse', 'HEAD'])).stdout.trim(); };
  return { dir, source, runtime, project, commit, first: await commit() };
}
test('start and resume follow main, reusing unchanged snapshots and keeping the latest offline', async t => {
  const f = await fixture(t), first = await start(f);
  assert.equal(first.runtimeVersion,'0.2.0');assert.match(first.runtimeDigest,/^[a-f0-9]{64}$/);assert.equal(first.revision, f.first); assert.equal(first.runtime, f.runtime);
  const snapshot = join(first.guidance, '..');
  assert.deepEqual((await readdir(snapshot)).sort(), ['SKILL.md', 'pin.json', 'references']);
  // The pin binds the instructions only: the version the work started on is information, and no folder or file hash of the runtime is kept.
  const pin = JSON.parse(await readFile(join(snapshot, 'pin.json'), 'utf8'));
  assert.deepEqual(Object.keys(pin).sort(), ['createdAt', 'files', 'minimumRuntime', 'repository', 'revision', 'runtimeVersion', 'schema', 'skill', 'task']);
  assert.equal(pin.runtimeVersion, '0.2.0'); assert.equal(pin.minimumRuntime, '0.2.0'); assert.doesNotMatch(JSON.stringify(pin), new RegExp(f.runtime.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await writeFile(join(f.source, 'SKILL.md'), `---\nname: ${skill}\n---\nSecond guidance\n`); const secondCommit = await f.commit();
  const second = await start(f); assert.equal(second.revision, secondCommit);
  const options = { ...f, task: first.task };
  assert.equal((await resume({ ...options, cached: true })).revision, f.first);
  const refreshed = await resume(options);
  assert.equal(refreshed.revision, secondCommit);
  assert.equal(refreshed.task, first.task);
  assert.equal(refreshed.freshness, 'current-at-resume');
  assert.match(refreshed.notice, /Guidance changed/);
  assert.match(await readFile(first.guidance, 'utf8'), /First guidance/);
  assert.equal((await resume(options)).guidance, refreshed.guidance);
  assert.equal(await tasks(f), 2);
  assert.equal((await resume({ ...options, cached: true })).guidance, refreshed.guidance);
  await rm(f.source, { recursive: true });
  const continued = await resume({ ...f, task: first.task });
  assert.equal(continued.runtimeVersion,'0.2.0');assert.equal(continued.runtimeDigest,first.runtimeDigest);assert.equal(continued.freshness, 'offline'); assert.equal(continued.revision, secondCommit);
  assert.equal(continued.runtime, f.runtime); assert.match(continued.notice, /Could not check/); assert.equal('startedRuntimeVersion' in continued, false);
  assert.match(await readFile(continued.guidance, 'utf8'), /Second guidance/);
  const cached=await resume({ ...f, task: first.task, cached: true });assert.equal(cached.freshness, 'cached-by-choice');assert.equal(cached.runtimeVersion,'0.2.0');
});
test('a changed guidance snapshot is refused on resume; a changed runtime is not', async t => {
  const f = await fixture(t), pin = await start(f);
  await chmod(join(pin.guidance, '../references/design.md'), 0o600);
  await writeFile(join(pin.guidance, '../references/design.md'), 'Changed');
  await assert.rejects(resume({ ...f, task: pin.task }), /guidance changed/);
  // The same version with different bytes: the work continues on what is installed, and its digest says the code differs.
  const second = await start(f); await writeFile(join(f.runtime, 'scripts/helper.mjs'), 'Changed runtime');
  const continued = await resume({ ...f, task: second.task });
  assert.equal(continued.runtime, f.runtime); assert.equal(continued.runtimeVersion, '0.2.0'); assert.notEqual(continued.runtimeDigest, second.runtimeDigest); assert.equal('notice' in continued, false);
  assert.match(await readFile(continued.guidance, 'utf8'), /First guidance/);
});
test('incompatible guidance does not create a task and releases the refresh lock', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '9.0.0' })); await f.commit();
  await assert.rejects(start(f), /requires 9\.0\.0 or newer; installed 0\.2\.0/);
  assert.deepEqual((await readdir(join(f.project, '.' + skill, 'guidance'))).sort(), ['repository.git']);
});
const guide = (f, text) => writeFile(join(f.source, 'SKILL.md'), `---\nname: ${skill}\n---\n${text} guidance\n`);
const needs = (f, minimumRuntime) => writeFile(join(f.source, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime }));
const index = (f, lastCompatible, extra = {}) => writeFile(join(f.source, 'guidance/compatibility.json'), JSON.stringify({ schema: 1, skill, lastCompatible, ...extra }));
const installed = (f, version) => writeFile(join(f.runtime, 'package.json'), JSON.stringify({ name: pkg.name, version }));
const cached = f => readdir(join(f.project, '.' + skill, 'guidance')), tasks = async f => (await readdir(join(f.project, '.' + skill, 'guidance/tasks'))).length;
const shallow = async f => (await exec('git', ['--git-dir=' + join(f.project, '.' + skill, 'guidance/repository.git'), 'rev-parse', '--is-shallow-repository'])).stdout.trim();
test('a runtime one minimum behind gets the last compatible guidance and is told an update exists', async t => {
  const f = await fixture(t); await guide(f, 'Second'); const last = await f.commit();
  await guide(f, 'Third'); await needs(f, '0.3.0'); await index(f, { '0.2.0': last }); await f.commit();
  const older = await start(f);
  assert.equal(older.revision, last); assert.equal(older.freshness, 'last-compatible'); assert.equal(older.runtimeVersion, '0.2.0'); assert.equal(older.currentMinimumRuntime, '0.3.0');
  assert.match(older.notice, /older guidance/i); assert.match(older.notice, /installed runtime is 0\.2\.0/); assert.match(older.notice, /needs 0\.3\.0 or newer/);
  assert.match(await readFile(older.guidance, 'utf8'), /Second guidance/);
  assert.deepEqual((await readdir(join(older.guidance, '..'))).sort(), ['SKILL.md', 'pin.json', 'references']);
  assert.equal((await resume({ ...f, task: older.task })).revision, last);
  // The pin records what the older guidance itself needs, not what current guidance needs.
  assert.equal(JSON.parse(await readFile(join(older.guidance, '..', 'pin.json'), 'utf8')).minimumRuntime, '0.2.0');
  assert.equal((await start(f)).revision, last);
  await installed(f, '0.3.0'); const current = await start(f);
  assert.equal(current.freshness, 'current-at-start'); assert.match(await readFile(current.guidance, 'utf8'), /Third guidance/);
});
test('a runtime that satisfies current guidance is unaffected by the compatibility index', async t => {
  const f = await fixture(t); await guide(f, 'Second'); await index(f, { '0.1.0': f.first }); const head = await f.commit();
  const result = await start(f);
  assert.equal(result.revision, head); assert.equal(result.freshness, 'current-at-start');
  assert.deepEqual(Object.keys(result).sort(), ['freshness', 'guidance', 'revision', 'runtime', 'runtimeDigest', 'runtimeVersion', 'task']);
  assert.deepEqual((await readdir(join(result.guidance, '..'))).sort(), ['SKILL.md', 'pin.json', 'references']);
  assert.equal(await shallow(f), 'true');
});
test('the newest entry the installed runtime satisfies is used; with none, the task is refused', async t => {
  const f = await fixture(t); await guide(f, 'Second'); await needs(f, '0.3.0'); const second = await f.commit();
  await guide(f, 'Third'); await needs(f, '0.10.0'); const third = await f.commit();
  await guide(f, 'Fourth'); await needs(f, '0.11.0'); await index(f, { '0.10.0': third, '0.2.0': f.first, '0.3.0': second }); await f.commit();
  for (const [version, revision] of [['0.2.0', f.first], ['0.2.9', f.first], ['0.3.0', second], ['0.9.9', second], ['0.10.0', third], ['0.10.4', third]]) {
    await installed(f, version); const result = await start(f);
    assert.equal(result.revision, revision); assert.equal(result.currentMinimumRuntime, '0.11.0'); assert.match(result.notice, new RegExp(`installed runtime is ${version.replaceAll('.', '\\.')} `));
  }
  await installed(f, '0.1.9'); const before = await tasks(f);
  await assert.rejects(start(f), error => /requires 0\.11\.0 or newer; installed 0\.1\.9/.test(error.message) && !/index/.test(error.message));
  assert.equal(await tasks(f), before);
});
test('a compatible runtime still gets an update notice, and a new minimum is checked again on resume', async t => {
  const f = await fixture(t), first = await start(f);
  const options = { ...f, task: first.task };
  await writeFile(join(f.source, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '0.2.0', version: '0.3.0' }));
  const update = await f.commit();
  const result = await resume(options);
  assert.equal(result.latestRuntimeVersion, '0.3.0');
  assert.equal(result.runtimeVersion, '0.2.0');
  assert.match(result.notice, /trusted installer/);
  await needs(f, '0.4.0'); await f.commit();
  await assert.rejects(resume(options), /requires 0\.4\.0/);
  assert.equal((await resume({ ...options, cached: true })).revision, update);
  await index(f, { '0.2.0': update }); const latest = await f.commit();
  assert.equal((await resume(options)).freshness, 'last-compatible');
  await installed(f, '0.4.0');
  assert.equal((await resume(options)).revision, latest);
});
test('a saved task cannot redirect its latest snapshot outside the task folder', async t => {
  const f = await fixture(t), first = await start(f);
  const pointer = join(first.guidance, '..', 'latest');
  await writeFile(pointer, '../outside');
  await assert.rejects(resume({ ...f, task: first.task }), /Invalid saved guidance pointer/);
  await rm(pointer); await symlink(first.guidance, pointer);
  await assert.rejects(resume({ ...f, task: first.task }), /regular guidance file/);
});
test('a malformed compatibility index refuses rather than guessing', async t => {
  const f = await fixture(t), path = join(f.source, 'guidance/compatibility.json'); await guide(f, 'Second'); await needs(f, '0.3.0');
  const refused = /requires 0\.3\.0 or newer; installed 0\.2\.0.*compatibility index is invalid/;
  for (const raw of ['not json', 'null', '[]', JSON.stringify({ schema: 1, skill }), JSON.stringify({ schema: 2, skill, lastCompatible: { '0.2.0': f.first } }), JSON.stringify({ schema: 1, skill: 'another-skill', lastCompatible: { '0.2.0': f.first } }), JSON.stringify({ schema: 1, skill, lastCompatible: [f.first] })]) {
    await writeFile(path, raw); await f.commit(); await assert.rejects(start(f), refused, raw);
  }
  for (const [minimum, revision] of [['0.2.0', f.first.slice(0, 12)], ['0.2.0', f.first.toUpperCase()], ['0.2.0', 'main'], ['0.2.0', 'refs/heads/main'], ['0.2.0', '--upload-pack=sh'], ['0.2.0', f.first + '^'], ['0.2.0', [f.first]], ['0.2.0', null], ['v0.2.0', f.first], ['0.2', f.first], ['00.2.0', f.first], ['0.2.0-rc.1', f.first]]) {
    await index(f, { '0.1.0': f.first, [minimum]: revision }); await f.commit(); await assert.rejects(start(f), refused, JSON.stringify([minimum, revision]));
  }
  await index(f, { '0.2.0': f.first }); await chmod(path, 0o755); await f.commit(); await assert.rejects(start(f), refused);
  await rm(path); await symlink('manifest.json', path); await f.commit(); await assert.rejects(start(f), refused);
  assert.deepEqual(await cached(f), ['repository.git']); assert.equal(await shallow(f), 'true');
});
test('the compatibility index cannot select guidance outside the trusted main history', async t => {
  const f = await fixture(t), other = await fixture(t), refused = /requires 0\.3\.0 or newer; installed 0\.2\.0.*compatibility index is invalid/;
  await guide(other, 'Foreign'); const foreign = await other.commit();
  await exec('git', ['-C', f.source, 'checkout', '-q', '-b', 'unmerged']); await guide(f, 'Unmerged'); const unmerged = await f.commit();
  await exec('git', ['-C', f.source, 'checkout', '-q', 'main']); await guide(f, 'Withdrawn'); const withdrawn = await f.commit();
  assert.equal((await start(f)).revision, withdrawn); await exec('git', ['-C', f.source, 'reset', '-q', '--hard', f.first]);
  await guide(f, 'Second'); await needs(f, '0.3.0'); const tooNew = await f.commit(), before = await tasks(f);
  // None of the first four is on main: never merged, another repository's, unknown, and one this cache still
  // holds from before main was rewritten. The last is on main but needs a newer runtime.
  for (const [revision, extra] of [[unmerged], [foreign, { repository: other.source, source: other.source }], ['a'.repeat(40)], [withdrawn], [tooNew]]) {
    await guide(f, 'Latest ' + revision); await index(f, { '0.2.0': revision }, extra); await f.commit();
    await assert.rejects(start(f), refused, revision);
  }
  assert.equal(await tasks(f), before);
  await index(f, { '0.2.0': f.first }); await f.commit(); assert.equal((await start(f)).revision, f.first);
});
test('the published compatibility index names commits in this history that needed each earlier minimum', async () => {
  const read = async name => JSON.parse(await readFile(new URL('../guidance/' + name, import.meta.url))), published = await read('compatibility.json'), current = (await read('manifest.json')).minimumRuntime;
  assert.equal(published.schema, 1); assert.equal(published.skill, skill); assert.ok(Object.keys(published.lastCompatible).length);
  for (const [minimum, revision] of Object.entries(published.lastCompatible)) {
    assert.match(minimum, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/); assert.match(revision, /^[a-f0-9]{40}$/);
    assert.ok(minimum.localeCompare(current, 'en', { numeric: true }) < 0, `${minimum} is still the current minimum, so its last commit is not known yet`);
    // Checked where this checkout has the history; a release ZIP or shallow clone does not.
    const repository = fileURLToPath(new URL('../', import.meta.url)), then = await exec('git', ['-C', repository, 'show', `${revision}:guidance/manifest.json`]).catch(() => null);
    if (!then) continue;
    assert.equal(JSON.parse(then.stdout).minimumRuntime, minimum); await exec('git', ['-C', repository, 'merge-base', '--is-ancestor', revision, 'HEAD']);
  }
});
test('fetch failures preserve existing tasks and never claim current guidance', async t => {
  const f = await fixture(t), pin = await start(f);
  await assert.rejects(start({ ...f, source: join(f.dir, 'missing') }), /fetch failed/);
  assert.equal((await resume({ ...f, task: pin.task })).revision, f.first);
});
test('rejects symlink or executable guidance and unsafe caches', async t => {
  const f = await fixture(t);
  await symlink('../SKILL.md', join(f.source, 'references/link.md')); await f.commit();
  await assert.rejects(start(f), /regular non-executable/);
  await rm(join(f.source, 'references/link.md'));
  await chmod(join(f.source, 'references/design.md'), 0o755); await f.commit();
  await assert.rejects(start(f), /regular non-executable/);
  const cache = join(f.project, '.' + skill, 'guidance'); await rm(cache, { recursive: true });
  await symlink(f.runtime, cache); await assert.rejects(start(f), /Unsafe guidance directory/);
});
test('rejects explicit revision selection and malformed task IDs', async t => {
  const f = await fixture(t); await writeFile(join(f.source, 'references/design.md'), 'New'); await f.commit();
  await assert.rejects(start({ ...f, revision: f.first }), /follows main/);
  await assert.rejects(resume({ ...f, task: '../escape' }), /Invalid saved task/);
});
test('refresh lock refuses concurrent updates without deleting another owner’s lock', async t => {
  const f = await fixture(t), cache = join(f.project, '.' + skill, 'guidance'); await mkdir(cache, { recursive: true });
  await writeFile(join(cache, '.sync-lock'), 'owner'); await assert.rejects(start(f), /Another guidance refresh/);
  assert.equal(await readFile(join(cache, '.sync-lock'), 'utf8'), 'owner');
});

test('installed discovery entry is the small bootstrap while executable helpers stay local', async t => {
 const dir=await realpath(await mkdtemp(join(tmpdir(),'harness-bootstrap-install-')));t.after(()=>rm(dir,{recursive:true,force:true}));
 const result=await install({home:join(dir,'home'),shared:join(dir,'shared')});
 assert.equal(result.runtimeVersion,pkg.version);
 const installed=JSON.parse((await exec(process.execPath,[join(result.runtime,'scripts/harness-slides.mjs'),'version'])).stdout);assert.equal(installed.runtimeVersion,pkg.version);assert.equal(installed.runtime,result.runtime);
 assert.equal((await exec(process.execPath,[join(dir,'home/.agents/skills/harness-slides/scripts/harness-slides.mjs'),'--version'])).stdout.trim(),'Harness Slides '+pkg.version);
 assert.equal(await readFile(join(result.runtime,'SKILL.md'),'utf8'),await readFile(new URL('../bootstrap/SKILL.md',import.meta.url),'utf8'));
 assert.notEqual(await readFile(join(result.runtime,'SKILL.md'),'utf8'),await readFile(new URL('../SKILL.md',import.meta.url),'utf8'));
 assert.match(await readFile(join(result.runtime,'scripts/sync-guidance.mjs'),'utf8'),/Refresh instructions only/);
});

// The installed layout: <shared>/versions/<id> holds the code and <shared>/current points at it. An update installs a
// new folder, moves the pointer and removes the old folder.
async function installedFixture(t) {
  const f = await fixture(t), shared = join(f.dir, 'shared'), current = join(shared, 'current');
  const put = async (id, version, helper) => {
    const folder = join(shared, 'versions', id); await mkdir(join(folder, 'scripts'), { recursive: true });
    await writeFile(join(folder, 'package.json'), JSON.stringify({ name: pkg.name, version })); await writeFile(join(folder, 'package-lock.json'), '{}'); await writeFile(join(folder, 'scripts/helper.mjs'), helper);
    await rm(current, { force: true }); await symlink('versions/' + id, current); return folder;
  };
  return { ...f, shared, current, put, runtime: await put('0.2.0-aaaaaaaaaaaaaaaaaaaa', '0.2.0', 'First helper') };
}
test('start, resume and cached hand out the stable installed address, never the version folder', async t => {
  const f = await installedFixture(t);
  // Reached through the pointer, through the version folder itself (as Node reports a running script), or through a skill link.
  const link = join(f.dir, 'skill-link'); await symlink(f.current, link);
  for (const runtime of [f.current, f.runtime, link]) {
    const started = await start({ ...f, runtime }); assert.equal(started.runtime, f.current);
    assert.equal((await resume({ ...f, runtime, task: started.task })).runtime, f.current);
    assert.equal((await resume({ ...f, runtime, task: started.task, cached: true })).runtime, f.current);
    assert.doesNotMatch(await readFile(join(started.guidance, '..', 'pin.json'), 'utf8'), /versions/);
  }
});
test('after an update, saved work resumes on the installed runtime at the same address, with a notice', async t => {
  const f = await installedFixture(t), pin = await start({ ...f, runtime: f.current });
  assert.equal(pin.runtime, f.current); assert.equal(pin.runtimeVersion, '0.2.0'); assert.equal('notice' in pin, false);
  const old = f.runtime; await f.put('0.3.0-bbbbbbbbbbbbbbbbbbbb', '0.3.0', 'New installed helper'); await rm(old, { recursive: true }); await rm(f.source, { recursive: true });
  for (const cached of [false, true]) {
    const continued = await resume({ ...f, task: pin.task, runtime: f.current, cached });
    assert.equal(continued.runtime, f.current); assert.equal(continued.runtimeVersion, '0.3.0'); assert.equal(continued.startedRuntimeVersion, '0.2.0');
    assert.notEqual(continued.runtimeDigest, pin.runtimeDigest); assert.equal(continued.revision, f.first); assert.equal(continued.freshness, cached ? 'cached-by-choice' : 'offline');
    assert.match(continued.notice, /started on runtime 0\.2\.0 and continues on the installed 0\.3\.0/); assert.equal(continued.notice.includes('\n'), false);
    assert.match(await readFile(continued.guidance, 'utf8'), /First guidance/);
  }
});
test('a pin written by an earlier version resumes on the current runtime after its version folder is deleted', async t => {
  const f = await installedFixture(t), started = await start({ ...f, runtime: f.current }), file = join(started.guidance, '..', 'pin.json');
  // What 0.18.0 and earlier wrote: the absolute version folder, its version and a hash of every runtime file; no minimumRuntime.
  const { minimumRuntime, ...kept } = JSON.parse(await readFile(file, 'utf8')), { files, ...head } = kept;
  const legacy = { ...head, runtime: f.runtime, runtimeVersion: '0.2.0', runtimeFiles: { 'package-lock.json': 'a'.repeat(64), 'package.json': 'b'.repeat(64), 'scripts/helper.mjs': 'c'.repeat(64) }, files };
  await chmod(file, 0o600); await writeFile(file, JSON.stringify(legacy, null, 2) + '\n'); await chmod(file, 0o400);
  const old = f.runtime; await f.put('0.3.0-bbbbbbbbbbbbbbbbbbbb', '0.3.0', 'New installed helper'); await rm(old, { recursive: true }); await rm(f.source, { recursive: true });
  await assert.rejects(readdir(old), /ENOENT/);
  const continued = await resume({ ...f, task: started.task, runtime: f.current });
  assert.equal(continued.runtime, f.current); assert.equal(continued.runtimeVersion, '0.3.0'); assert.equal(continued.startedRuntimeVersion, '0.2.0'); assert.match(continued.notice, /0\.2\.0.*0\.3\.0/);
  assert.equal(continued.revision, f.first); assert.match(await readFile(continued.guidance, 'utf8'), /First guidance/);
  // Nothing was migrated: the saved pin is exactly as the earlier version left it.
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), legacy);
  // A pin whose recorded folder still exists but no longer matches is equally unbound.
  await mkdir(join(old, 'scripts'), { recursive: true }); await writeFile(join(old, 'package.json'), JSON.stringify({ name: 'something-else', version: '9.9.9' }));
  assert.equal((await resume({ ...f, task: started.task, runtime: f.current })).runtime, f.current);
});
test('saved guidance that needs a newer runtime than the one installed is refused with the update message', async t => {
  const f = await installedFixture(t); await f.put('0.3.0-bbbbbbbbbbbbbbbbbbbb', '0.3.0', 'Newer helper');
  await guide(f, 'Second'); await needs(f, '0.3.0'); await f.commit();
  const pin = await start({ ...f, runtime: f.current }); assert.equal(pin.runtimeVersion, '0.3.0'); assert.equal(pin.freshness, 'current-at-start');
  // An older release is installed again: these instructions may name commands it does not have.
  await f.put('0.2.0-aaaaaaaaaaaaaaaaaaaa', '0.2.0', 'First helper');
  for (const cached of [false, true]) await assert.rejects(resume({ ...f, task: pin.task, runtime: f.current, cached }), /^Error: (Saved|Current) guidance needs a newer installed runtime: requires 0\.3\.0 or newer; installed 0\.2\.0\. Update with this skill’s trusted installer\.$/);
  // New work on that older runtime still gets the existing refusal, or older guidance through the compatibility index.
  await assert.rejects(start({ ...f, runtime: f.current }), /^Error: Current guidance needs a newer installed runtime: requires 0\.3\.0 or newer; installed 0\.2\.0\. Update with this skill’s trusted installer\.$/);
  await index(f, { '0.2.0': f.first }); await f.commit();
  const older = await start({ ...f, runtime: f.current }); assert.equal(older.freshness, 'last-compatible'); assert.equal(older.revision, f.first); assert.equal(older.runtime, f.current);
  // With the newer runtime back, the saved task continues; a pin with a malformed minimum is invalid rather than trusted.
  await f.put('0.3.0-bbbbbbbbbbbbbbbbbbbb', '0.3.0', 'Newer helper');
  const refreshed = await resume({ ...f, task: pin.task, runtime: f.current });
  assert.equal(refreshed.runtimeVersion, '0.3.0');
  const file = join(refreshed.guidance, '..', 'pin.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  await chmod(file, 0o600); await writeFile(file, JSON.stringify({ ...saved, minimumRuntime: 'latest' }));
  await assert.rejects(resume({ ...f, task: pin.task, runtime: f.current }), /Invalid saved guidance pin/);
});

// A project can arrive with a .harness-slides/guidance/repository.git someone else made. Nothing in it may choose
// which guidance start returns or run a command: not its config, its hooks, or files that redirect what git reads.
async function planted(f, configure) {
  const repository = join(f.project, '.' + skill, 'guidance/repository.git'), markers = join(f.dir, 'markers');
  for (const path of [join(f.project, '.' + skill), markers]) await rm(path, { recursive: true, force: true });
  await mkdir(markers);
  await exec('git', ['init', '-q', '--bare', '--initial-branch=main', repository]);
  const script = async (path, name) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, `#!/bin/sh\ntouch '${join(markers, name)}'\n`); await chmod(path, 0o755); return path; };
  const set = (...pair) => exec('git', ['config', '--file', join(repository, 'config'), ...pair]);
  await configure({ repository, set, script, markers });
  return markers;
}
const hooks = ['reference-transaction', 'post-checkout', 'post-merge', 'pre-auto-gc', 'fsmonitor-watchman', 'post-index-change'];
test('a planted guidance repository config can neither redirect start nor run a command', async t => {
  const f = await fixture(t), other = await fixture(t); await guide(other, 'Foreign'); await other.commit();
  const scenarios = {
    'url insteadOf': ({ set }) => set(`url.${other.source}.insteadOf`, f.source),
    'url insteadOf to a command': async ({ set, markers }) => { await set('protocol.ext.allow', 'always'); await set(`url.ext::sh -c touch% ${join(markers, 'ext')}.insteadOf`, f.source); },
    'remote URL': async ({ set }) => { await set('remote.origin.url', other.source); await set('remote.origin.fetch', '+refs/heads/*:refs/heads/*'); },
    'included config': async ({ repository, set }) => { const extra = join(repository, '..', 'extra.config'); await writeFile(extra, `[url "${other.source}"]\n\tinsteadOf = ${f.source}\n`); await set('include.path', extra); },
    'hooks path and hooks': async ({ repository, set, script, markers }) => {
      for (const hook of hooks) { await script(join(markers, 'hooks', hook), 'hooksPath-' + hook); await script(join(repository, 'hooks', hook), 'hooks-' + hook); }
      await set('core.hooksPath', join(markers, 'hooks'));
    },
    'fsmonitor': async ({ set, script, markers }) => set('core.fsmonitor', await script(join(markers, 'bin', 'fsmonitor'), 'fsmonitor')),
    'other executable settings': async ({ set, script, markers }) => {
      for (const key of ['core.sshCommand', 'core.gitProxy', 'credential.helper', 'core.askPass', 'gc.auto']) await set(key, key === 'gc.auto' ? '1' : await script(join(markers, 'bin', key), key));
      await set('http.proxy', 'http://127.0.0.1:9'); await set('core.alternateRefsCommand', await script(join(markers, 'bin', 'alternate-refs'), 'alternate-refs'));
    },
  };
  for (const [name, configure] of Object.entries(scenarios)) {
    const markers = await planted(f, configure), result = await start(f);
    assert.equal(result.revision, f.first, name); assert.match(await readFile(result.guidance, 'utf8'), /First guidance/, name);
    assert.deepEqual((await readdir(markers)).filter(item => !['hooks', 'bin'].includes(item)), [], name);
  }
});
test('a planted guidance repository cannot substitute objects or history', async t => {
  const f = await fixture(t), other = await fixture(t); await guide(other, 'Foreign'); const foreign = await other.commit();
  await guide(f, 'Second'); const head = await f.commit();
  const borrow = async ({ repository }) => { await mkdir(join(repository, 'objects/info'), { recursive: true }); await writeFile(join(repository, 'objects/info/alternates'), join(other.source, '.git/objects') + '\n'); };
  // Replacement refs and grafts are honoured by default, so either would make a commit read as another.
  let markers = await planted(f, async state => { await borrow(state); await exec('git', ['--git-dir=' + state.repository, 'update-ref', 'refs/replace/' + head, foreign]); });
  let result = await start(f);
  assert.equal(result.revision, head); assert.match(await readFile(result.guidance, 'utf8'), /Second guidance/);
  markers = await planted(f, async state => { await borrow(state); await mkdir(join(state.repository, 'info'), { recursive: true }); await writeFile(join(state.repository, 'info/grafts'), `${head} ${foreign}\n`); });
  assert.equal((await start(f)).revision, head);
  // A repository whose commondir points at another one would have git use that one's config, objects and refs.
  markers = await planted(f, async ({ repository }) => writeFile(join(repository, 'commondir'), join(other.source, '.git') + '\n'));
  result = await start(f); assert.equal(result.revision, head); assert.match(await readFile(result.guidance, 'utf8'), /Second guidance/);
  assert.deepEqual(await readdir(markers), []);
});

test('batched guidance preserves exact blob boundaries and rejects invalid or oversized files', async t => {
  const f = await fixture(t);
  const content = 'Résumé · 説明\n\nblob 0\n';
  await writeFile(join(f.source,'references/design.md'),content);
  const file = join(f.source,'references/empty.md');
  await writeFile(file,'');
  await f.commit();
  const result = await start(f);
  const reference = name => readFile(join(result.guidance,'../references',name),'utf8');
  assert.equal(await reference('design.md'),content);
  assert.equal(await reference('empty.md'),'');
  await writeFile(file,Buffer.from([0xff]));
  await f.commit();
  await assert.rejects(start(f),/utf-8/i);
  await writeFile(file,Buffer.alloc(1024*1024+1));
  await f.commit();
  await assert.rejects(start(f),/size limit/);
  assert.equal(await tasks(f),1);
});
test('a first start without a network uses the guidance the runtime was installed with, and main\'s once it is back', async t => {
  const f = await fixture(t), home = join(f.dir, 'home'), repo = fileURLToPath(new URL('../', import.meta.url));
  const { runtime } = await install({ home, shared: join(f.dir, 'shared') }), helper = join(home, '.claude/skills', skill, 'scripts/sync-guidance.mjs');
  // No Git on PATH: the fetch fails as it does without a network.
  const offline = async (...args) => JSON.parse((await exec(process.execPath, [helper, ...args, '--project', f.project], { env: { HOME: home, PATH: join(f.dir, 'no-tools') } })).stdout);
  const first = await offline('start');
  assert.equal(first.freshness, 'offline'); assert.match(first.notice, /Could not check for newer guidance\. Using the guidance installed with this runtime\./);
  // The full guidance, not the small discovery entry, with the references it names.
  assert.equal(await readFile(first.guidance, 'utf8'), await readFile(join(repo, 'SKILL.md'), 'utf8'));
  assert.deepEqual((await readdir(join(first.guidance, '../references'))).sort(), (await readdir(join(repo, 'references'))).sort());
  const again = await offline('resume', '--task', first.task); assert.equal(again.revision, first.revision); assert.equal(again.freshness, 'offline');
  const online = await resume({ project: f.project, runtime, source: f.source, task: first.task }).catch(error => error);
  assert.equal(online.revision, f.first); assert.equal(online.freshness, 'current-at-resume'); assert.match(await readFile(online.guidance, 'utf8'), /First guidance/);
  // Guidance that was fetched but is not acceptable is refused, not replaced by the installed one.
  await writeFile(join(f.source, 'guidance/manifest.json'), JSON.stringify({ schema: 2, skill, entry: 'SKILL.md', minimumRuntime: '0.2.0' })); await f.commit();
  await assert.rejects(start({ project: f.project, runtime, source: f.source }), /Unsupported guidance contract/);
});
