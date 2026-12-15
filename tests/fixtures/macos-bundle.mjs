// A stand-in for the unzipped macOS bundle: the real install.sh, uninstall.sh, wrappers and installer helpers around
// small scripts in place of the tools, one invented brand and a Harness Brand whose installer only copies and links.
// It needs no download, so the install, upgrade and uninstall tests run on any Apple Silicon Mac, CI's included.
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { componentDigests } from '../../tools/bundle-macos/components.mjs';

const tools = fileURLToPath(new URL('../../tools/bundle-macos/', import.meta.url));
const arm = process.arch === 'arm64' || spawnSync('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout?.trim() === '1';
const macos = Number(spawnSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout?.split('.')[0]);
/** Why these tests cannot run here, or false. */
export const skip = !(process.platform === 'darwin' && arm && macos >= 15) && 'needs an Apple Silicon Mac with macOS 15 or later';
// CI's macOS job sets this, so that a runner these tests cannot run on fails instead of skipping them.
if (skip && process.env.HARNESS_BUNDLE_TESTS === '1') throw new Error(`The macOS bundle tests cannot run here: ${skip}.`);

const write = (root, files) => { for (const [name, text] of Object.entries(files)) { const path = join(root, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); if (text.startsWith('#!')) chmodSync(path, 0o755); } };

// Harness Brand's installer as install.sh sees it: a copy in versions/<id>, the current link, the skill links, the
// shortcut, the brands-folder setting; an older release refused unless told --replace. STAND_IN_STOP names a file to
// make once the links are there, and then it waits to be stopped.
const brandInstaller = `import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const source = fileURLToPath(new URL('..', import.meta.url)), args = process.argv.slice(2), home = process.env.HOME;
const version = folder => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version;
const shared = join(home, 'Library', 'Application Support', 'Harness Brand'), current = join(shared, 'current'), id = version(source) + '-' + randomUUID().slice(0, 8);
if (process.env.STAND_IN_FAIL) { console.error('no matching distribution'); process.exit(1); }
if (existsSync(current) && version(current).localeCompare(version(source), 'en', { numeric: true }) > 0 && !args.includes('--replace')) { console.error('an older release'); process.exit(1); }
for (let line = 0; line < 40; line++) console.log('detail line ' + line);
const root = join(shared, 'versions', id), point = (link, to) => { mkdirSync(dirname(link), { recursive: true }); rmSync(link, { recursive: true, force: true }); symlinkSync(to, link); };
cpSync(source, root, { recursive: true });
mkdirSync(join(root, 'rebrand', '.venv', 'bin'), { recursive: true });
writeFileSync(join(root, 'rebrand', '.venv', 'bin', 'python3'), '#!/bin/sh\\nexit 0\\n', { mode: 0o755 });
mkdirSync(join(root, 'brand-skills', 'example-brand'), { recursive: true });
writeFileSync(join(root, 'brand-skills', 'example-brand', 'SKILL.md'), '# Example\\n\\npython3 scripts/brand.py FILE\\n');
point(current, join('versions', id));
for (const agent of ['.claude', '.codex']) { point(join(home, agent, 'skills', 'harness-brand'), current); point(join(home, agent, 'skills', 'example-brand'), join(current, 'brand-skills', 'example-brand')); }
if (process.env.STAND_IN_STOP) { writeFileSync(process.env.STAND_IN_STOP, ''); await new Promise(done => setTimeout(done, 60000)); }
for (const other of readdirSync(join(shared, 'versions'))) if (other !== id) rmSync(join(shared, 'versions', other), { recursive: true });
const data = args[args.indexOf('--data') + 1], pointer = join(home, '.config', 'harness-brand', 'data');
mkdirSync(dirname(pointer), { recursive: true }); writeFileSync(pointer, data + '\\n');
`;

/** A Harness Brand release folder of the given version. */
export function makeBrandRelease(root, version) {
  write(root, {
    'package.json': JSON.stringify({ name: 'harness-brand', version }, null, 2),
    'SKILL.md': '# Harness Brand\n\nnode scripts/harness-brand.mjs brands\n',
    'references/rebranding.md': 'node scripts/harness-brand.mjs doctor\npython3 scripts/brand.py FILE\n',
    'references/document-templates.md': 'python3 scripts/brand.py FILE\n',
    'references/harness-slides.md': 'node <Harness Brand>/scripts/harness-brand.mjs contract\n',
    'references/slide-review.md': 'node <Harness Brand>/scripts/harness-brand.mjs presentation\n',
    'scripts/harness-brand.mjs': "console.log('example: Example Co (usable)');\n",
    'scripts/install-mac.mjs': brandInstaller,
  });
  return root;
}

/** The unzipped folder of a bundle with the given versions; `brands` adds or replaces files in brands/. */
export function makeBundle(root, { version = '9.9.9', brandVersion = '2.0.0', commit = 'c0ffee1234567890c0ffee1234567890c0ffee12', brands = {} } = {}) {
  const folder = join(root, `harness-slides-macos-arm64-${version}`), payload = join(folder, 'payload');
  const says = text => `#!/bin/sh\necho '${text}'\n`;
  write(payload, {
    'vendor/node/bin/node': `#!/bin/sh\nexec '${process.execPath}' "$@"\n`,
    'vendor/python/bin/python3': says('Python 3.14.0'), 'vendor/gcloud/bin/gcloud': says('Google Cloud CLI stand-in'),
    'vendor/poppler/etc/fonts/fonts.conf': '<fontconfig/>\n',
    ...Object.fromEntries(['pdftoppm', 'pdfinfo', 'pdftotext'].map(tool => [`vendor/poppler/bin/${tool}`, says(`${tool} stand-in`)])),
    'runtime/SKILL.md': `---\nname: harness-slides\n---\nRun "@BUNDLE@/bin/node". Version ${version}.\n`,
    'runtime/package.json': JSON.stringify({ name: 'harness-slides', version }),
    'runtime/scripts/harness-slides.mjs': "console.log(process.argv[2] === 'doctor' ? JSON.stringify({ tools: { node: { available: true } }, routes: { local: { ready: true } } }) : 'Harness Slides stand-in');\n",
    'brands/example/pack/brand.json': '{"id":"example"}\n', 'brands/example/rebrand/entry.json': '{"skill":"example-brand"}\n', 'brands/icon-libraries/plain/library.zip': 'icons', ...Object.fromEntries(Object.entries(brands).map(([name, text]) => [`brands/${name}`, text])),
    'brand-shortcuts.txt': 'example-brand\n', 'wheels/stand_in-1.0-py3-none-any.whl': 'wheel', 'licenses/LICENSE': 'license\n', 'THIRD_PARTY_NOTICES.md': 'none\n',
  });
  cpSync(join(tools, 'wrappers'), join(payload, 'bin'), { recursive: true });
  for (const file of readdirSync(join(payload, 'bin'))) chmodSync(join(payload, 'bin', file), file === 'env.sh' ? 0o644 : 0o755);
  makeBrandRelease(join(payload, 'harness-brand'), brandVersion);
  mkdirSync(join(payload, 'installer'));
  for (const file of ['rewrite-harness-brand.mjs', 'components.mjs']) cpSync(join(tools, file), join(payload, 'installer', file));
  for (const file of ['install.sh', 'uninstall.sh']) { cpSync(join(tools, file), join(folder, file)); chmodSync(join(folder, file), 0o755); }
  writeFileSync(join(payload, 'bundle.json'), JSON.stringify({ schema: 1, name: 'harness-slides-macos-bundle', version, commit, builtAt: '2026-01-01T00:00:00.000Z',
    libreoffice: { version: '1.0', url: 'https://example.com/none.dmg', sha256: '0'.repeat(64), sizeMB: 1 }, harnessBrand: { version: brandVersion, commit }, brands: { ids: ['example'], shortcuts: ['example-brand'] },
    wheels: { 'stand_in-1.0-py3-none-any.whl': createHash('sha256').update('wheel').digest('hex') }, components: componentDigests(payload) }, null, 2) + '\n');
  return folder;
}

/** A temporary folder with an empty home, and what a test does with them. `path` goes first on PATH. */
export function sandbox(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-macos-bundle-'))), home = join(root, 'home'); mkdirSync(home);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const support = join(home, 'Library', 'Application Support');
  const env = (extra = {}) => ({ HOME: home, PATH: `${extra.path ? `${extra.path}:` : ''}/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: root, HARNESS_BUNDLE_NO_CLIPBOARD: '1', HARNESS_BUNDLE_APPS_DIR: join(root, 'no-apps'), ...extra.env });
  const run = (script, folder, args, extra) => spawnSync('/bin/bash', [join(folder, script), ...args], { cwd: folder, encoding: 'utf8', input: '', env: env(extra) });
  return { root, home, support, dest: join(support, 'Harness Slides Bundle'), brand: join(support, 'Harness Brand'), kept: join(home, 'Harness Slides kept files'), env,
    install: (folder, args = [], extra) => run('install.sh', folder, ['--skip-login', '--no-libreoffice', ...args], extra),
    uninstall: (folder, args = [], extra) => run('uninstall.sh', folder, args, extra),
    start: (folder, extra) => spawn('/bin/bash', [join(folder, 'install.sh'), '--skip-login', '--no-libreoffice'], { cwd: folder, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: env(extra) }),
    // Every file and link under a folder, without the logs and the kept files.
    files: (from = home) => { const found = []; const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name), rel = relative(from, path); if (rel === join('Library', 'Logs')) continue; if (entry.isDirectory()) walk(path); else found.push(rel); } }; walk(from); return found.sort(); } };
}
export const read = (...parts) => readFileSync(join(...parts), 'utf8');
