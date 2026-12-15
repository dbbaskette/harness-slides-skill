import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInstall } from '../tools/bundle-macos/check-install.mjs';
import { checkWheelPins, refuseOverwrite, stageHarnessBrand, writeInstructions } from '../tools/bundle-macos/release.mjs';
import { makeBundle, read, skip } from './fixtures/macos-bundle.mjs';

// What makes a macOS zip traceable: pinned Harness Brand, pinned wheels, no second zip for a version, instructions with
// the checksum, and an installer that was run before the zip was written.
const tools = fileURLToPath(new URL('../tools/bundle-macos/', import.meta.url));
const temp = t => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'harness-bundle-release-'))); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

test('Harness Brand is taken from its pinned commit, whatever the clone holds now', async t => {
  const root = temp(t), clone = join(root, 'clone');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: clone, encoding: 'utf8' }).trim();
  const commit = message => { git('add', '--all'); git('commit', '--quiet', '-m', message); return git('rev-parse', 'HEAD'); };
  mkdirSync(clone); git('init', '--quiet');
  put(join(clone, 'package.json'), '{"name":"harness-brand","version":"2.0.0"}');
  put(join(clone, 'SKILL.md'), 'pinned'); put(join(clone, 'tests/a.mjs'), ''); put(join(clone, 'docs/private-plan.md'), '');
  put(join(clone, 'scripts/lib/install.mjs'), "export const SHIPPED = ['SKILL.md', 'package.json', 'scripts', 'docs'];\nexport const shipped = path => path !== 'docs/private-plan.md';\n");
  const pinned = commit('2.0.0');
  put(join(clone, 'package.json'), '{"name":"harness-brand","version":"2.1.0"}'); const later = commit('2.1.0');
  put(join(clone, 'SKILL.md'), 'not committed');
  const want = { url: clone, commit: pinned, version: '2.0.0', cache: join(root, 'cache') };
  for (const from of [{ checkout: clone }, {}]) {   // a local clone, then fetched by commit id
    const into = await stageHarnessBrand({ ...want, ...from, into: join(root, 'staged') });
    assert.equal(read(into, 'SKILL.md'), 'pinned');
    assert.deepEqual(readdirSync(into).sort(), ['SKILL.md', 'docs', 'package.json', 'scripts']);
    assert.ok(!existsSync(join(into, 'docs/private-plan.md')));
  }
  await assert.rejects(stageHarnessBrand({ ...want, checkout: clone, commit: later, into: join(root, 'other') }), /is harness-brand 2\.1\.0, not Harness Brand 2\.0\.0/);
  await assert.rejects(stageHarnessBrand({ ...want, checkout: clone, commit: '0'.repeat(40), into: join(root, 'other') }), /does not hold the pinned Harness Brand commit/);
});

test('every wheel is pinned by version and sha256, and a Harness Brand that needs another version stops the build', () => {
  const wheels = read(tools, 'wheels.txt');
  for (const line of wheels.split('\n').filter(each => each && !each.startsWith('#'))) assert.match(line, /^[\w.-]+==[\d.]+ --hash=sha256:[0-9a-f]{64}$/);
  for (const name of ['lxml', 'Pillow', 'python-docx', 'python-pptx', 'typing_extensions', 'XlsxWriter']) assert.match(wheels, new RegExp(`^${name}==`, 'm'));
  const pinned = /^lxml==(\S+)/m.exec(wheels)[1];
  checkWheelPins(`# a note\nlxml==${pinned}\ntyping-extensions==${/^typing_extensions==(\S+)/m.exec(wheels)[1]}\n`, wheels);
  assert.throws(() => checkWheelPins('lxml==0.0.1\n', wheels), /needs lxml 0\.0\.1, and wheels\.txt pins/);
  assert.throws(() => checkWheelPins('another==1.0\n', wheels), /pins none/);
  assert.throws(() => checkWheelPins('lxml>=1\n', wheels), /not pinned exactly/);
  assert.match(read(tools, 'versions.env'), /^HARNESS_BRAND_COMMIT=[0-9a-f]{40}$/m);
});

test('a zip of the same version from another commit or other brands is never replaced', t => {
  const root = temp(t), name = 'harness-slides-macos-arm64-9.9.9', zip = join(root, `${name}.zip`);
  refuseOverwrite(zip, { commit: 'a' });
  put(join(root, name, 'payload/bundle.json'), JSON.stringify({ commit: 'a', brands: { commit: 'b' } }));
  execFileSync('python3', ['-m', 'zipfile', '-c', zip, `${name}/`], { cwd: root });
  refuseOverwrite(zip, { commit: 'a', brandsCommit: 'b' });
  assert.throws(() => refuseOverwrite(zip, { commit: 'c', brandsCommit: 'b' }), /already exists and was built from commit a\. It was left as it is: raise the version/);
  assert.throws(() => refuseOverwrite(zip, { commit: 'a', brandsCommit: 'd' }), /with other brands/);
  writeFileSync(zip, 'not a zip');
  assert.throws(() => refuseOverwrite(zip, { commit: 'a' }), /something else/);
});

test('the instructions name the version, the zip and its checksum, and keep an edited earlier copy', t => {
  const root = temp(t), file = join(root, 'Harness Slides 9.9.9 - install instructions.txt'), template = read(tools, 'instructions.txt.template');
  const values = { VERSION: '9.9.9', FOLDER: 'harness-slides-macos-arm64-9.9.9', SIZE_MB: '12', SHA256: 'f'.repeat(64), BRAND_NAMES: 'Example Co', LINK: 'LINK' };
  writeInstructions(template, file, values);
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /@[A-Z0-9_]+@|https?:\/\//);
  assert.match(text, new RegExp(`shasum -a 256 ~/Downloads/harness-slides-macos-arm64-9\\.9\\.9\\.zip[^]*${'f'.repeat(64)}`));
  writeFileSync(file, 'with my link');
  writeInstructions(template, file, values);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.ok(readdirSync(root).some(name => /\(before .*\)\.txt$/.test(name) && read(root, name) === 'with my link'));
  assert.throws(() => writeInstructions(template, file, {}), /@VERSION@, which has no value/);
});

test('a staged bundle is installed and uninstalled before it is zipped', { skip }, t => {
  const folder = makeBundle(temp(t));
  assert.deepEqual(checkInstall(folder), { version: '9.9.9', harnessBrand: '2.0.0' });
  // The failure of the first 1.8.0 zip: a Harness Brand without a file the bundle's installer rewrites.
  rmSync(join(folder, 'payload/harness-brand/references/document-templates.md'));
  assert.throws(() => checkInstall(folder), /install\.sh failed \(exit 1\)[^]*Harness Brand was not fully installed/);
});
