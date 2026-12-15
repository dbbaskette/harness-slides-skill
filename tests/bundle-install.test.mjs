import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { makeBrandRelease, makeBundle, read, sandbox, skip } from './fixtures/macos-bundle.mjs';

// The macOS bundle's install.sh and uninstall.sh, run for real with macOS's bash 3.2 in a temporary home against a
// stand-in bundle (fixtures/macos-bundle.mjs): what they install, what of a person's they keep, and what they say.
const mac = { skip };
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const ok = done => { assert.equal(done.status, 0, done.stdout + done.stderr); return done; };
const links = (home, ...names) => names.map(name => join(home, name)).filter(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());
const kept = box => (existsSync(box.kept) ? box.files(box.kept).map(name => name.split('/').slice(1).join('/')) : []);
const brandCurrent = box => join(box.brand, 'current');
/** Harness Brand as a person installs it: its own installer, straight into the sandbox's home. */
const ownBrand = (box, version) => ok(spawnSync(process.execPath, [join(makeBrandRelease(join(box.root, `brand-${version}`), version), 'scripts', 'install-mac.mjs'), '--replace', '--data', join(box.root, 'my-brands')], { encoding: 'utf8', env: box.env() }));

test('an install and an uninstall leave nothing behind, and the screen shows no installer detail', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  const installed = ok(box.install(folder));
  assert.match(installed.stdout, /==> Harness Slides 9\.9\.9 is installed for Claude Code/);
  assert.doesNotMatch(installed.stdout + installed.stderr, /detail line/);
  const logs = join(box.home, 'Library', 'Logs', 'Harness Slides');
  assert.match(read(logs, readdirSync(logs)[0]), /detail line 39/, 'the detail is in the log');
  for (const name of ['.claude/skills/harness-slides', '.claude/skills/harness-brand', '.claude/skills/example-brand', '.codex/skills/harness-brand']) assert.ok(existsSync(join(box.home, name, 'SKILL.md')), name);
  assert.match(read(box.home, '.claude/skills/harness-slides/SKILL.md'), /Harness Slides Bundle\/bin\/node"/);
  ok(box.uninstall(folder));
  assert.deepEqual(box.files(), []);
});

test('uninstall keeps brands and files a person added or changed, in a named folder it lists', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  put(join(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  put(join(box.dest, 'brands/example/my-notes.md'), 'notes');
  put(join(box.dest, 'brands/example/pack/brand.json'), '{"id":"edited!"}');
  put(join(box.dest, 'my deck.pptx'), 'deck');
  const done = ok(box.uninstall(folder));
  assert.deepEqual(kept(box), ['brands/example/my-notes.md', 'brands/example/pack/brand.json', 'brands/mine/pack/brand.json', 'my deck.pptx']);
  assert.match(done.stdout, /Kept for you:[^]*Harness Slides kept files[^]*brands\/mine \(1 file\)/);
  assert.ok(!existsSync(box.dest));
});

test('uninstall keeps a person\'s brand when the install left no list of its own brand files (1.8.0 and earlier)', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  rmSync(join(box.support, '.Harness Slides Bundle.record', 'brands.sha256'), { force: true });
  put(join(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  ok(box.uninstall(folder));
  assert.deepEqual(kept(box), ['brands/mine/pack/brand.json']);
});

test('uninstall removes nothing of the bundle while a person\'s files cannot be moved out of it', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  put(join(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  writeFileSync(box.kept, 'in the way');
  const done = box.uninstall(folder);
  assert.equal(done.status, 1);
  assert.match(done.stderr, /could not be moved/i);
  assert.ok(existsSync(join(box.dest, 'brands/mine/pack/brand.json')));
});

test('an upgrade keeps added brands in place and puts changed or added files of a shipped brand aside', mac, t => {
  const box = sandbox(t), first = makeBundle(box.root), second = makeBundle(box.root, { version: '9.10.0', brands: { 'example/pack/rules.md': 'new rules' } });
  ok(box.install(first));
  put(join(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  put(join(box.dest, 'brands/example/my-notes.md'), 'notes');
  put(join(box.dest, 'brands/example/pack/brand.json'), '{"id":"edited!"}');
  const done = ok(box.install(second));
  assert.match(done.stdout, /Upgraded Harness Slides bundle 9\.9\.9 → 9\.10\.0/);
  assert.equal(read(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  assert.equal(read(box.dest, 'brands/example/pack/brand.json'), '{"id":"example"}\n');
  assert.deepEqual(kept(box), ['brands/example/my-notes.md', 'brands/example/pack/brand.json']);
  assert.match(done.stdout.split('is installed for Claude Code')[1], /Kept for you[^]*brands\/example \(2 files\)/);
  // An upgrade over an untouched install puts nothing aside.
  const clean = sandbox(t); ok(clean.install(first)); ok(clean.install(second));
  assert.deepEqual(kept(clean), []);
});

test('a harness-slides folder in the skills folder is moved aside whole and can be put back; a Git checkout is asked about', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root), skill = join(box.home, '.claude/skills/harness-slides');
  put(join(skill, 'SKILL.md'), 'name: harness-slides\n'); put(join(skill, 'my-work.md'), 'work');
  put(join(box.home, '.agents/skills/harness-slides/SKILL.md'), 'name: harness-slides\n'); put(join(box.home, '.agents/skills/harness-slides/mine.md'), 'mine');
  writeFileSync(join(box.home, '.Trash'), 'cannot be written');
  const done = ok(box.install(folder));
  const aside = readdirSync(join(box.home, '.claude')).find(name => name.startsWith('harness-slides.before-bundle.'));
  assert.equal(read(box.home, '.claude', aside, 'my-work.md'), 'work');
  assert.ok(kept(box).some(name => name.endsWith('/mine.md')), kept(box).join());
  assert.match(done.stdout.split('is installed for Claude Code')[1], /Kept for you[^]*Harness Slides kept files[^]*before-bundle/);
  assert.equal(readlinkSync(join(box.home, '.agents/skills/harness-slides')), join(box.dest, 'runtime'));
  ok(box.uninstall(folder, ['--restore-previous']));
  assert.equal(read(skill, 'my-work.md'), 'work');
  mkdirSync(join(skill, '.git'));
  const refused = box.install(folder);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Left the existing skill in place; nothing was installed/);
  assert.doesNotMatch(refused.stderr, /install failed|Send that file/);
  assert.equal(read(skill, 'my-work.md'), 'work');
});

test('links of an earlier repository install in other agents\' skills folders lead to the bundle, until it is uninstalled', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root), old = join(box.support, 'Harness Slides');
  put(join(old, 'versions/1.0.0/SKILL.md'), 'name: harness-slides\n'); symlinkSync('versions/1.0.0', join(old, 'current'));
  const agents = ['.claude', '.agents', '.cursor', '.codex'].map(agent => `${agent}/skills/harness-slides`);
  for (const name of agents) { mkdirSync(dirname(join(box.home, name)), { recursive: true }); symlinkSync(join(old, 'current'), join(box.home, name)); }
  ok(box.install(folder));
  for (const name of agents) assert.equal(readlinkSync(join(box.home, name)), join(box.dest, 'runtime'), name);
  assert.ok(!existsSync(old) && readdirSync(join(box.home, '.Trash')).length === 1);
  ok(box.uninstall(folder));
  assert.deepEqual(links(box.home, ...agents), []);
});

test('an earlier shared runtime that cannot go to the Trash is kept', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root), old = join(box.support, 'Harness Slides');
  put(join(old, 'versions/1.0.0/SKILL.md'), 'name: harness-slides\n');
  writeFileSync(join(box.home, '.Trash'), 'cannot be written');
  ok(box.install(folder));
  assert.ok(!existsSync(old));
  assert.deepEqual(kept(box).filter(name => name.endsWith('versions/1.0.0/SKILL.md')).length, 1);
});

test('a Harness Brand updated since the install is asked about, copied, and put back by uninstall', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  ownBrand(box, '2.1.0');
  const asked = box.install(folder);
  assert.equal(asked.status, 1);
  assert.match(asked.stdout, /Harness Brand 2\.1\.0[^]*newer than[^]*2\.0\.0/);
  assert.doesNotMatch(asked.stderr, /install failed/);
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.1.0');
  ok(box.install(folder, ['--force']));
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.0.0');
  ok(box.uninstall(folder));
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.1.0');
  assert.ok(existsSync(join(box.home, '.claude/skills/harness-brand/SKILL.md')), 'and its skill link');
});

test('uninstall leaves a Harness Brand that was updated after the install, with its links', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  ownBrand(box, '2.1.0');
  const done = ok(box.uninstall(folder));
  assert.match(done.stdout, /Harness Brand 2\.1\.0[^]*updated after this bundle installed it/);
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.1.0');
  assert.ok(existsSync(join(box.home, '.codex/skills/harness-brand/SKILL.md')));
});

test('a bundle with an older Harness Brand asks before it replaces its own newer one', mac, t => {
  const box = sandbox(t), newer = makeBundle(box.root, { version: '9.10.0', brandVersion: '2.1.0' }), older = makeBundle(box.root);
  ok(box.install(newer));
  assert.equal(box.install(older).status, 1);
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.1.0');
  const back = ok(box.install(older, ['--force']));
  assert.match(back.stdout, /Went back from Harness Slides bundle 9\.10\.0 to 9\.9\.9/);
  assert.equal(JSON.parse(read(brandCurrent(box), 'package.json')).version, '2.0.0');
  assert.match(ok(box.install(older)).stdout, /Reinstalled Harness Slides bundle 9\.9\.9/);
});

test('stopped while Harness Brand installs, then run again and uninstalled: no links are left', mac, async t => {
  const box = sandbox(t), folder = makeBundle(box.root), mark = join(box.root, 'linked');
  const child = box.start(folder, { env: { STAND_IN_STOP: mark } }); child.stdout.resume(); child.stderr.resume();
  const ended = once(child, 'exit');
  for (let i = 0; i < 300 && !existsSync(mark); i++) await new Promise(done => setTimeout(done, 100));
  assert.ok(existsSync(mark)); process.kill(-child.pid, 'SIGINT');
  assert.equal((await ended)[0], 130);
  ok(box.install(folder));
  ok(box.uninstall(folder));
  assert.deepEqual(box.files(), []);
});

test('a reused tool that no longer runs is copied again', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  const tool = join(box.dest, 'vendor/poppler/bin/pdftoppm'), size = read(tool).length;
  writeFileSync(tool, 'exit 1 #'.padEnd(size, '#'));
  const done = ok(box.install(folder));
  assert.match(done.stdout, /replaced {2}vendor\/poppler \([^)]*does not run\)/);
  assert.match(done.stdout, /reused {4}vendor\/node/);
  assert.match(done.stdout, /ok {2}pdftoppm/);
});

test('an install that would not fit says so and changes nothing', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root), path = join(box.root, 'bin');
  put(join(path, 'df'), '#!/bin/sh\necho Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\necho /dev/disk 1000000 999000 1000 99% 1 1 1% /\n'); chmodSync(join(path, 'df'), 0o755);
  const done = box.install(folder, [], { path });
  assert.equal(done.status, 1);
  assert.match(done.stderr, /Not enough free space[^]*Nothing was installed or changed/);
  assert.doesNotMatch(done.stderr, /network drive|Send that file/);
  assert.deepEqual(box.files(), []);
});

test('an install with a tool or Harness Brand that failed does not end under a success heading', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  const done = box.install(folder, [], { env: { STAND_IN_FAIL: '1' } });
  assert.equal(done.status, 1);
  assert.doesNotMatch(done.stdout, /is installed for Claude Code/);
  assert.match(done.stdout, /==> Harness Slides 9\.9\.9 is installed, but not all of it works/);
  assert.match(done.stdout, /no matching distribution/, 'the installer\'s last lines are shown when it fails');
});

test('uninstall after an upgrade that was killed removes what it had moved aside', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root);
  ok(box.install(folder));
  const aside = join(box.support, '.Harness Slides Bundle.replaced.99999999');
  put(join(aside, 'moved.txt'), 'brands\n'); mkdirSync(join(aside, 'parts'));
  put(join(box.dest, 'brands/mine/pack/brand.json'), '{"id":"mine"}');
  renameSync(join(box.dest, 'brands'), join(aside, 'parts/brands'));
  ok(box.uninstall(folder));
  assert.deepEqual(box.files().filter(name => !name.startsWith('Harness Slides kept files')), []);
  assert.deepEqual(kept(box), ['brands/mine/pack/brand.json']);
});

test('--diagnose never copies Google credentials and stops without a temporary folder', mac, t => {
  const box = sandbox(t), folder = makeBundle(box.root), spy = join(box.root, 'spy');
  ok(box.install(folder));
  put(join(box.home, '.config/gcloud/credentials.db'), 'invented credential');
  // gcloud, while --diagnose runs, writes down every copy of the credential it can see in the temporary folder.
  put(join(box.dest, 'vendor/gcloud/bin/gcloud'), `#!/bin/sh\ngrep -rl 'invented credential' "$PWD" "$CLOUDSDK_CONFIG" >> '${spy}'\nexit 0\n`);
  chmodSync(join(box.dest, 'vendor/gcloud/bin/gcloud'), 0o755);
  const done = ok(box.uninstall(folder, ['--diagnose']));
  assert.match(done.stdout, /Google sign-in: yes/);
  assert.equal(existsSync(spy) ? read(spy) : '', '');
  assert.deepEqual(readdirSync(box.root).filter(name => name.startsWith('harness-slides-diagnose')), []);
  if (read(folder, 'install.sh').includes('|| work=/tmp')) assert.fail('a failed mktemp would end in rm -rf /tmp');
  const blocked = ok(box.install(folder, ['--diagnose'], { env: { TMPDIR: join(box.root, 'missing') } }));
  assert.match(blocked.stdout, /Could not make a temporary folder/);
});
