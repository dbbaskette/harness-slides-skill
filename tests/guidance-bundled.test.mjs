import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink, realpath, cp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { install } from '../scripts/install.mjs';
import { start, resume } from '../scripts/sync-guidance.mjs';
const exec = promisify(execFile), pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url))), skill = pkg.name === 'harness-slides' ? 'harness-slides' : 'harness-research';
const revision = 'a'.repeat(40), helper = fileURLToPath(new URL('../scripts/sync-guidance.mjs', import.meta.url));
// A runtime, a content project and a bundled guidance folder, with no Git repository anywhere.
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'harness-bundled-guidance-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  const bundled = join(dir, 'guidance-bundle'), runtime = join(dir, 'runtime'), project = join(dir, 'content');
  for (const path of [join(bundled, 'references'), join(bundled, 'guidance'), join(bundled, 'scripts'), join(runtime, 'scripts'), project]) await mkdir(path, { recursive: true });
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ name: pkg.name, version: '0.2.0' }));
  await writeFile(join(runtime, 'package-lock.json'), '{}'); await writeFile(join(runtime, 'scripts/helper.mjs'), '');
  await writeFile(join(bundled, 'SKILL.md'), `---\nname: ${skill}\n---\nBundled guidance\n`);
  await writeFile(join(bundled, 'references/design.md'), 'Bundled reference');
  await writeFile(join(bundled, 'scripts/helper.mjs'), "throw new Error('not guidance');");
  await writeFile(join(bundled, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '0.2.0' }));
  await writeFile(join(bundled, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision }));
  return { dir, bundled, runtime, project };
}
const run = (f, fromDir = f.bundled) => start({ project: f.project, runtime: f.runtime, fromDir });
test('bundled guidance starts offline with the bundle revision, and its task resumes and opens cached', async t => {
  const f = await fixture(t), first = await run(f);
  assert.equal(first.freshness, 'bundled'); assert.equal(first.revision, revision); assert.equal(first.runtime, f.runtime); assert.equal(first.runtimeVersion, '0.2.0');
  assert.match(await readFile(first.guidance, 'utf8'), /Bundled guidance/);
  const snapshot = join(first.guidance, '..');
  // Only the allowlisted instructions are copied: no scripts, no source record, no Git repository.
  assert.deepEqual((await readdir(snapshot)).sort(), ['SKILL.md', 'pin.json', 'references']);
  assert.deepEqual((await readdir(join(f.project, '.' + skill, 'guidance'))).sort(), ['tasks']);
  const pin = JSON.parse(await readFile(join(snapshot, 'pin.json'), 'utf8'));
  assert.equal(pin.origin, 'bundled'); assert.equal(pin.revision, revision); assert.equal(pin.minimumRuntime, '0.2.0'); assert.deepEqual(Object.keys(pin.files).sort(), ['SKILL.md', 'references/design.md']);
  // The bundle can change or go away; the task keeps its own snapshot.
  await rm(f.bundled, { recursive: true });
  const continued = await resume({ project: f.project, runtime: f.runtime, task: first.task });
  assert.equal(continued.freshness, 'offline'); assert.equal(continued.revision, revision); assert.match(await readFile(continued.guidance, 'utf8'), /Bundled guidance/);
  assert.equal((await resume({ project: f.project, runtime: f.runtime, task: first.task, cached: true })).freshness, 'cached-by-choice');
});
test('bundled guidance is refused when it needs a newer runtime, has a bad record or holds a link', async t => {
  const f = await fixture(t);
  await writeFile(join(f.bundled, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '9.0.0' }));
  await assert.rejects(run(f), /requires 9\.0\.0 or newer; installed 0\.2\.0/);
  for (const minimumRuntime of ['1.0', 'latest', 2, undefined]) {
    await writeFile(join(f.bundled, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime }));
    await assert.rejects(run(f), /Invalid bundled guidance manifest/);
  }
  await writeFile(join(f.bundled, 'guidance/manifest.json'), JSON.stringify({ schema: 1, skill, entry: 'SKILL.md', minimumRuntime: '0.2.0' }));
  await writeFile(join(f.bundled, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision: 'main' }));
  await assert.rejects(run(f), /Invalid bundled guidance source record/);
  await writeFile(join(f.bundled, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision }));
  await symlink(join(f.dir, 'runtime/package.json'), join(f.bundled, 'references/linked.md'));
  await assert.rejects(run(f), /regular files only/);
  await rm(join(f.bundled, 'references/linked.md'));
  await rm(join(f.bundled, 'SKILL.md'));
  await assert.rejects(run(f), /missing or too large/);
  // No refusal leaves a task or the refresh lock behind.
  assert.deepEqual(await readdir(join(f.project, '.' + skill, 'guidance')), []);
  await assert.rejects(start({ project: f.project, runtime: f.runtime, fromDir: f.bundled, revision }), /no revision or source/);
});
test('bundled guidance reads only the entry and instruction folders, so other folders are never visited', async t => {
  const f = await fixture(t);
  // A link would be refused inside references/; in scripts/ or guidance/ it is not even looked at.
  await symlink(join(f.dir, 'runtime'), join(f.bundled, 'scripts/linked'));
  await symlink(join(f.dir, 'runtime/package.json'), join(f.bundled, 'guidance/linked.md'));
  const result = await run(f);
  assert.equal(result.freshness, 'bundled');
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(result.guidance, '..', 'pin.json'), 'utf8')).files).sort(), ['SKILL.md', 'references/design.md']);
});
test('the command line takes --from-dir for start only and runs without git on PATH', async t => {
  const f = await fixture(t);
  const env = { HOME: f.dir, PATH: join(f.dir, 'no-tools') };
  // The command line runs on this checkout as its runtime; the bundled folder alone supplies the guidance.
  const { stdout } = await exec(process.execPath, [helper, 'start', '--project', f.project, '--from-dir', f.bundled], { env });
  const result = JSON.parse(stdout);
  assert.equal(result.freshness, 'bundled'); assert.equal(result.revision, revision);
  await assert.rejects(exec(process.execPath, [helper, 'resume', '--project', f.project, '--task', result.task, '--from-dir', f.bundled], { env }), /Invalid guidance action options/);
  const resumed = JSON.parse((await exec(process.execPath, [helper, 'resume', '--project', f.project, '--task', result.task], { env })).stdout);
  assert.equal(resumed.revision, revision);
});
test('a runtime that carries bundled-guidance/ starts from it when no folder, source or revision is given', async t => {
  const f = await fixture(t), shipped = join(f.runtime, 'bundled-guidance');
  await cp(f.bundled, shipped, { recursive: true });
  // As Harness Brand calls it: a project and nothing else.
  const result = await start({ project: f.project, runtime: f.runtime });
  assert.equal(result.freshness, 'bundled'); assert.equal(result.revision, revision);
  assert.equal(JSON.parse(await readFile(join(result.guidance, '..', 'pin.json'), 'utf8')).origin, 'bundled');
  // An explicit folder still wins over the shipped one.
  const other = 'b'.repeat(40);
  await writeFile(join(f.bundled, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision: other }));
  assert.equal((await run(f)).revision, other);
  await writeFile(join(shipped, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision: other }));
  await writeFile(join(shipped, 'SKILL.md'), 'Updated bundle');
  const refreshed = await resume({ project: f.project, runtime: f.runtime, task: result.task });
  assert.equal(refreshed.revision, other);
  assert.equal(refreshed.freshness, 'bundled');
  assert.equal(await readFile(refreshed.guidance, 'utf8'), 'Updated bundle');
  // A record for this skill with a bad revision is still the bundle's: it is refused, not skipped for the network.
  await writeFile(join(shipped, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision: 'main' }));
  await assert.rejects(start({ project: f.project, runtime: f.runtime }), /Invalid bundled guidance source record/);
});
test('a bundled-guidance/ folder whose record is not a schema 1 record for this skill is not used', async t => {
  const f = await fixture(t), shipped = join(f.runtime, 'bundled-guidance');
  await cp(f.bundled, shipped, { recursive: true });
  // Started in a process with no Git on PATH: falling through to the usual start shows as a failed fetch.
  const attempt = () => exec(process.execPath, ['--input-type=module', '-e', `import { start } from ${JSON.stringify(pathToFileURL(helper).href)}; await start({ project: ${JSON.stringify(f.project)}, runtime: ${JSON.stringify(f.runtime)} });`], { env: { HOME: f.dir, PATH: join(f.dir, 'no-tools') } });
  for (const record of [{ schema: 2, skill, revision }, { schema: 1, skill: 'another-skill', revision }, 'not json']) {
    await writeFile(join(shipped, 'guidance-source.json'), typeof record === 'string' ? record : JSON.stringify(record));
    await assert.rejects(attempt(), /Guidance fetch failed/);
  }
  await writeFile(join(shipped, 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision }));
  await exec(process.execPath, ['--input-type=module', '-e', `import { start } from ${JSON.stringify(pathToFileURL(helper).href)}; const r = await start({ project: ${JSON.stringify(f.project)}, runtime: ${JSON.stringify(f.runtime)} }); if (r.freshness !== 'bundled') process.exit(3);`], { env: { HOME: f.dir, PATH: join(f.dir, 'no-tools') } });
});
test('the repository installer never installs a bundled-guidance/ folder', async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'harness-install-no-bundled-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = fileURLToPath(new URL('..', import.meta.url)), source = join(dir, 'source');
  for (const name of ['SKILL.md', 'LICENSE', 'NOTICE.md', 'package.json', 'package-lock.json', 'bootstrap', 'guidance', 'references', 'scripts', 'examples']) await cp(join(repo, name), join(source, name), { recursive: true });
  // Even a source that carries one (as the macOS bundle's runtime does) installs without it.
  await mkdir(join(source, 'bundled-guidance'));
  await writeFile(join(source, 'bundled-guidance', 'guidance-source.json'), JSON.stringify({ schema: 1, skill, revision }));
  const shared = join(dir, 'shared'), home = join(dir, 'home');
  await install({ source, shared, home, targets: [join(home, '.claude/skills', skill)], dependencies: false });
  const installed = await realpath(join(shared, 'current'));
  await assert.rejects(stat(join(installed, 'bundled-guidance')), { code: 'ENOENT' });
  assert.ok((await stat(join(installed, 'scripts', 'sync-guidance.mjs'))).isFile());
});
test('a runtime without bundled-guidance/ keeps fetching public main', async t => {
  const f = await fixture(t);
  // This checkout is such a runtime: with no Git on PATH, start fails at the fetch instead of using any local folder.
  await assert.rejects(exec(process.execPath, [helper, 'start', '--project', f.project], { env: { HOME: f.dir, PATH: join(f.dir, 'no-tools') } }), /Guidance fetch failed/);
  await assert.rejects(stat(join(fileURLToPath(new URL('..', import.meta.url)), 'bundled-guidance')), { code: 'ENOENT' });
});
