import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, copyFile, rm, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The macOS bundle's install.sh keeps a private log of every run in ~/Library/Logs/Harness Slides, ends a failed run with
// a summary naming the log, and with --diagnose writes a report without changing anything. Run with macOS's own bash
// 3.2 against a folder holding only install.sh and a stand-in payload/bundle.json, with HOME a temporary folder.
const installer = fileURLToPath(new URL('../tools/bundle-macos/install.sh', import.meta.url));
const mac = process.platform === 'darwin';
const secret = 'ya29.a0AbCdEf refresh_token=1//0gAbCdEfGhIjKlMnOpQrStUv someone@example.com';

async function setup(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-install-log-'))); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'harness-slides-macos-arm64-9.9.9'), home = join(root, 'home');
  await mkdir(join(folder, 'payload'), { recursive: true }); await mkdir(home);
  await copyFile(installer, join(folder, 'install.sh'));
  await writeFile(join(folder, 'payload', 'bundle.json'), JSON.stringify({ schema: 1, version: '9.9.9', commit: 'c0ffee1234567890' }, null, 2) + '\n');
  const run = (...args) => spawnSync('/bin/bash', [join(folder, 'install.sh'), ...args], { cwd: folder, encoding: 'utf8', input: '',
    env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: root, HARNESS_BUNDLE_NO_CLIPBOARD: '1', HARNESS_NOTE: secret } });
  return { root, folder, home, logs: join(home, 'Library', 'Logs', 'Harness Slides'), run };
}
async function listing(dir, skip) {
  const out = [];
  const walk = async (path) => { for (const entry of await readdir(path, { withFileTypes: true })) { const full = join(path, entry.name); if (full === skip) continue; out.push(relative(dir, full)); if (entry.isDirectory()) await walk(full); } };
  await walk(dir); return out.sort();
}
function assertPrivate(text, home) {
  for (const leak of [home, 'ya29.', 'refresh_token', '1//0gAbC', 'someone@example.com']) assert.ok(!text.includes(leak), `the log holds ${leak}`);
}

test('install.sh --diagnose writes a private report and changes nothing in the home folder', { skip: !mac && 'macOS only' }, async (t) => {
  const { home, logs, run } = await setup(t);
  const before = await listing(home, join(home, 'Library'));
  const result = run('--diagnose');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Installed bundle: none/);
  assert.match(result.stdout, /This folder holds Harness Slides 9\.9\.9, not installed yet/);
  const shown = /Diagnose log: (~\/Library\/Logs\/Harness Slides\/diagnose-\d{8}-\d{6}\.log)/.exec(result.stdout);
  assert.ok(shown, result.stdout);
  assert.deepEqual(await listing(home, join(home, 'Library')), before);
  const names = await readdir(logs);
  assert.deepEqual(names, [shown[1].split('/').pop()]);
  assert.equal((await stat(logs)).mode & 0o777, 0o700);
  assert.equal((await stat(join(logs, names[0]))).mode & 0o777, 0o600);
  const text = await readFile(join(logs, names[0]), 'utf8');
  assert.match(text, /^Harness Slides install\.sh: diagnose$/m);
  assert.match(text, /^This folder's bundle: 9\.9\.9, commit c0ffee1234567890/m);
  assert.match(text, /^macOS: \d+/m);
  assert.match(text, /^Skill folders:$/m);
  assert.match(text, /^Installed bundle \(~\/Library\/Application Support\/Harness Slides Bundle\): none$/m);
  assert.match(text, /HARNESS_NOTE=\[token removed\] \[credential removed\] \[email\]/);
  assertPrivate(text, home);
});

test('a failed install ends with a summary naming the step, the error and the log', { skip: !mac && 'macOS only' }, async (t) => {
  const { home, logs, run } = await setup(t);
  const result = run('--skip-login');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Harness Slides install failed$/m);
  assert.match(result.stderr, /^Step: /m);
  assert.match(result.stderr, /^Error: /m);
  assert.match(result.stderr, /^Full log: ~\/Library\/Logs\/Harness Slides\/install-\d{8}-\d{6}\.log$/m);
  assert.match(result.stderr, /^Send that file to whoever gave you Harness Slides\.$/m);
  const names = await readdir(logs);
  assert.equal(names.length, 1);
  const text = await readFile(join(logs, names[0]), 'utf8');
  assert.match(text, /^\d\d:\d\d:\d\d # Harness Slides install\.sh: install$/m);
  assert.match(text, /^\d\d:\d\d:\d\d # Options: --skip-login$/m);
  assert.match(text, /^\d\d:\d\d:\d\d ! ERROR: /m);
  assert.match(text, /^--:--:-- # Harness Slides install failed$/m);
  assertPrivate(text, home);
  // On the Macs the bundle is for, it stops where the stand-in payload is incomplete, before changing anything.
  const arm = spawnSync('/usr/bin/uname', ['-m'], { encoding: 'utf8' }).stdout.trim() === 'arm64';
  const major = Number(spawnSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout.split('.')[0]);
  if (arm && major >= 15) {
    assert.match(result.stderr, /^Step: Checking this folder and what is installed$/m);
    assert.match(result.stderr, /^Error: This zip is incomplete: it has no Harness Brand or brands in payload\/\./m);
    assert.deepEqual(await listing(home, join(home, 'Library', 'Logs')), ['Library']);
  }
});

test('install.sh keeps the newest 10 install logs', { skip: !mac && 'macOS only' }, async (t) => {
  const { logs, run } = await setup(t);
  await mkdir(logs, { recursive: true });
  for (let day = 1; day <= 12; day++) await writeFile(join(logs, `install-202001${String(day).padStart(2, '0')}-000000.log`), 'old\n');
  await writeFile(join(logs, 'diagnose-20200101-000000.log'), 'old\n');
  run('--skip-login');
  const names = (await readdir(logs)).sort();
  const installs = names.filter(name => name.startsWith('install-'));
  assert.equal(installs.length, 10);
  assert.ok(!installs.includes('install-20200103-000000.log'));
  assert.ok(installs.includes('install-20200104-000000.log'));
  assert.ok(installs.some(name => !name.startsWith('install-2020')));
  assert.ok(names.includes('diagnose-20200101-000000.log'));
});
