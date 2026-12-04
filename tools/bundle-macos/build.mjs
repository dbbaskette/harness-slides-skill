#!/usr/bin/env node
// Builds dist/harness-slides-macos-arm64-<version>.zip: Harness Slides plus Node, Python, Google Cloud CLI and Poppler,
// for Apple Silicon Macs running macOS 15 or later. Maintainer-run, on an Apple Silicon Mac. See README.md here.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, readdirSync, realpathSync, copyFileSync, chmodSync, statSync, lstatSync, mkdtempSync, cpSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { tmpdir, homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..');
const { values: options } = parseArgs({ options: { out: { type: 'string' }, cache: { type: 'string' }, 'keep-work': { type: 'boolean' }, 'harness-brand': { type: 'string' }, 'brand-data': { type: 'string' }, 'update-poppler': { type: 'boolean' }, help: { type: 'boolean' } } });
if (options.help) {
  console.log(`Usage: node tools/bundle-macos/build.mjs [--out DIR] [--cache DIR] [--keep-work] [--harness-brand DIR] [--brand-data DIR] [--update-poppler]
Builds the Apple Silicon macOS zip from the committed HEAD. Default output: dist/.
Poppler comes from the Homebrew bottles pinned in poppler-bottles.json, built for macOS 15; --update-poppler
re-pins them to Homebrew's current versions (commit the file, then build again).
The zip carries Harness Slides, Harness Brand (--harness-brand, default: the installed
~/Library/Application Support/Harness Brand/current), the brand packs of --brand-data (default: the folder
\`harness-brand data\` reports), the Python wheels its rebranding needs and the bundled tools.
It holds internal brand assets: do not share it outside the company.`);
  process.exit(0);
}
const out = resolve(options.out ?? join(repo, 'dist')), cache = resolve(options.cache ?? join(out, '.cache'));
// The oldest macOS the zip supports. install.sh checks the same version; poppler-bottles.json pins bottles built for it.
const MIN_MACOS = '15.0';
const log = message => console.log(`[bundle] ${message}`);
const fail = message => { console.error(`[bundle] ERROR: ${message}`); process.exit(1); };
const run = (command, args, opts = {}) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

if (process.platform !== 'darwin' || process.arch !== 'arm64') fail('Build on an Apple Silicon Mac (darwin arm64).');

// Pins.
const pins = Object.fromEntries(readFileSync(join(here, 'versions.env'), 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)]; }));
for (const key of ['NODE_VERSION', 'NODE_URL', 'NODE_SHASUMS_URL', 'NODE_SHA256', 'PYTHON_VERSION', 'PYTHON_URL', 'PYTHON_SHASUMS_URL', 'PYTHON_SHA256', 'GCLOUD_VERSION', 'GCLOUD_URL', 'GCLOUD_SHA256', 'LIBREOFFICE_VERSION', 'LIBREOFFICE_URL', 'LIBREOFFICE_SHA256', 'LIBREOFFICE_SIZE_MB']) if (!pins[key]) fail(`versions.env is missing ${key}`);
if (!/^https:\/\/download\.documentfoundation\.org\/.+\.dmg$/.test(pins.LIBREOFFICE_URL) || !/^[0-9a-f]{64}$/.test(pins.LIBREOFFICE_SHA256) || !/^\d+$/.test(pins.LIBREOFFICE_SIZE_MB)) fail('versions.env: LIBREOFFICE_URL must be a .dmg on download.documentfoundation.org, LIBREOFFICE_SHA256 a sha256 and LIBREOFFICE_SIZE_MB a number.');

// The zip is built from the committed tree, so it matches the revision it records.
const commit = run('git', ['-C', repo, 'rev-parse', 'HEAD']).trim();
if (run('git', ['-C', repo, 'status', '--porcelain']).trim()) log('WARNING: uncommitted changes are not included; the zip is built from HEAD ' + commit.slice(0, 12));
const pkg = JSON.parse(run('git', ['-C', repo, 'show', 'HEAD:package.json']));
const version = pkg.version, name = `harness-slides-macos-arm64-${version}`;
// The recorded build time is the source's, so rebuilding the same commit records the same bundle.json.
const epoch = process.env.SOURCE_DATE_EPOCH ?? run('git', ['-C', repo, 'show', '-s', '--format=%ct', 'HEAD']).trim();
if (!/^\d+$/.test(epoch)) fail('SOURCE_DATE_EPOCH must be whole seconds since 1970.');
const builtAt = new Date(Number(epoch) * 1000).toISOString();

// Harness Brand and the brand packs, chosen before anything is downloaded so a wrong folder fails fast.
const brandSource = findBrandSources();

mkdirSync(cache, { recursive: true });
const work = join(out, `.work-${process.pid}`); rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });
const stage = join(work, name), payload = join(stage, 'payload'), vendor = join(payload, 'vendor'), licenses = join(payload, 'licenses');
for (const dir of [vendor, licenses, join(payload, 'bin')]) mkdirSync(dir, { recursive: true });

// Downloads, cached by file name and verified on every build.
function download(url) {
  const file = join(cache, decodeURIComponent(basename(new URL(url).pathname)));
  if (!existsSync(file)) {
    log(`download ${url}`);
    run('curl', ['-fL', '--retry', '3', '--silent', '--show-error', '-o', file + '.part', url], { stdio: ['ignore', 'inherit', 'inherit'] });
    renameSync(file + '.part', file);
  }
  return file;
}
function verified(url, expected, sumsUrl) {
  const file = download(url), actual = sha256(file);
  if (actual !== expected) { rmSync(file); fail(`sha256 mismatch for ${basename(file)}: expected ${expected}, got ${actual} (cached copy removed)`); }
  if (sumsUrl) {
    // The publisher's checksum file is fetched fresh each build; the pin must agree with it.
    const sums = run('curl', ['-fsSL', '--retry', '3', sumsUrl]), wanted = decodeURIComponent(basename(new URL(url).pathname));
    const listed = sums.split('\n').map(line => line.trim().split(/\s+/)).find(([, listedName]) => listedName?.replace(/^\*/, '') === wanted);
    if (!listed) fail(`${basename(file)} is not listed in ${sumsUrl}`);
    if (listed[0] !== expected) fail(`pinned sha256 for ${basename(file)} disagrees with the publisher's checksum file`);
  }
  log(`verified ${basename(file)} ${expected}`);
  return file;
}
const extract = (archive, into) => { mkdirSync(into, { recursive: true }); run('tar', ['-xzf', archive, '-C', into]); };

// Node: the full download builds the runtime's packages; the zip ships only the node binary and its license.
const nodeArchive = verified(pins.NODE_URL, pins.NODE_SHA256, pins.NODE_SHASUMS_URL);
extract(nodeArchive, join(work, 'node-download'));
const nodeHome = join(work, 'node-download', `node-v${pins.NODE_VERSION}-darwin-arm64`), nodeBin = join(nodeHome, 'bin', 'node');
mkdirSync(join(vendor, 'node', 'bin'), { recursive: true });
copyFileSync(nodeBin, join(vendor, 'node', 'bin', 'node')); chmodSync(join(vendor, 'node', 'bin', 'node'), 0o755);
copyFileSync(join(nodeHome, 'LICENSE'), join(vendor, 'node', 'LICENSE'));

// Python.
const pythonArchive = verified(pins.PYTHON_URL, pins.PYTHON_SHA256, pins.PYTHON_SHASUMS_URL);
extract(pythonArchive, join(work, 'python-download'));
renameSync(join(work, 'python-download', 'python'), join(vendor, 'python'));

// Google Cloud CLI: the tarball as published, without running its installer or adding components.
const gcloudArchive = verified(pins.GCLOUD_URL, pins.GCLOUD_SHA256);
extract(gcloudArchive, join(work, 'gcloud-download'));
renameSync(join(work, 'gcloud-download', 'google-cloud-sdk'), join(vendor, 'gcloud'));

// Runtime: the same payload the repository installer copies, from HEAD, with the bundle's own entry SKILL.md.
// Guidance ships inside the runtime as bundled-guidance/: sync-guidance start uses it when given no source, so
// Harness Brand's guidance command (which passes only a project) also starts offline.
const runtime = join(payload, 'runtime'), guidance = join(runtime, 'bundled-guidance');
const archive = (paths, into) => { mkdirSync(into, { recursive: true }); execFileSync('/bin/bash', ['-c', 'set -euo pipefail; repo="$1"; into="$2"; shift 2; git -C "$repo" archive --format=tar HEAD -- "$@" | tar -xf - -C "$into"', 'bash', repo, into, ...paths], { stdio: 'inherit' }); };
archive(['SKILL.md', 'LICENSE', 'NOTICE.md', 'package.json', 'package-lock.json', 'bootstrap', 'guidance', 'references', 'scripts', 'examples'], runtime);
writeFileSync(join(runtime, 'SKILL.md'), readFileSync(join(here, 'SKILL.md.template'), 'utf8').replaceAll('@VERSION@', version).replaceAll('@REVISION@', commit.slice(0, 12)).replaceAll('@BRAND_IDS@', brandSource.brands.map(b => b.id).join(', ')));
log('npm ci --omit=dev --ignore-scripts (bundled node)');
// npm gets a clean environment, keeping only how this machine reaches the network (proxy and certificate settings).
const networkEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|ssl_cert_file|ssl_cert_dir)$/i.test(key)));
const npmrc = join(work, 'npmrc'); writeFileSync(npmrc, '');
run(nodeBin, [join(nodeHome, 'lib/node_modules/npm/bin/npm-cli.js'), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--cache', join(work, 'npm-cache'), '--userconfig', npmrc], { cwd: runtime, env: { ...networkEnv, HOME: work, PATH: `${join(nodeHome, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin` }, stdio: ['ignore', 'inherit', 'inherit'] });

// Guidance pinned to this zip: the full entry and references of the same commit, read offline by sync-guidance start.
archive(['SKILL.md', 'references', 'guidance'], guidance);
writeFileSync(join(guidance, 'guidance-source.json'), JSON.stringify({ schema: 1, skill: 'harness-slides', revision: commit }, null, 2) + '\n');

// Poppler: pdftoppm and pdfinfo with every non-system library, made relative to themselves and re-signed.
const poppler = relocatePoppler(join(vendor, 'poppler'));

// Wrappers.
for (const file of readdirSync(join(here, 'wrappers'))) { copyFileSync(join(here, 'wrappers', file), join(payload, 'bin', file)); chmodSync(join(payload, 'bin', file), file === 'env.sh' ? 0o644 : 0o755); }

// Harness Brand, the brand packs and the Python wheels its rebranding installs offline.
const brandBundle = stageBrands();

// Licenses and notices.
const python = { license: join(vendor, 'python', 'lib', 'python3.12', 'LICENSE.txt') };
if (!existsSync(python.license)) fail('Python license file not found in the python-build-standalone archive.');
const copyLicense = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); return to.slice(payload.length + 1); };
const notices = [
  { component: 'Node.js', version: pins.NODE_VERSION, license: 'MIT (and the bundled dependency licenses listed in the file)', source: `https://nodejs.org/dist/v${pins.NODE_VERSION}/`, files: [copyLicense(join(vendor, 'node', 'LICENSE'), join(licenses, 'node', 'LICENSE'))] },
  { component: 'Python (python-build-standalone)', version: pins.PYTHON_VERSION, license: 'PSF-2.0; the build also links third-party libraries (OpenSSL, SQLite, libffi, xz, zlib, bzip2, ncurses, readline/libedit, Tcl/Tk), documented at https://gregoryszorc.com/docs/python-build-standalone/main/running.html#licensing', source: 'https://github.com/astral-sh/python-build-standalone', files: [copyLicense(python.license, join(licenses, 'python', 'LICENSE.txt'))] },
  { component: 'Google Cloud CLI', version: pins.GCLOUD_VERSION, license: 'Apache-2.0 and the component licenses in the file', source: 'https://cloud.google.com/sdk', files: [copyLicense(join(vendor, 'gcloud', 'LICENSE'), join(licenses, 'gcloud', 'LICENSE'))] },
  ...poppler.notices.map(item => ({ ...item, files: item.files.map(file => copyLicense(file, join(licenses, 'poppler', item.formula, basename(file)))) })),
  ...brandBundle.notices,
];
const noticeText = ['# Third-party notices', '', `Harness Slides ${version} for macOS (Apple Silicon) includes the software below. Each`, 'component keeps its own license; the license texts are in `licenses/` inside the installed bundle', '(`~/Library/Application Support/Harness Slides Bundle/licenses/`) and in `payload/licenses/` in this zip.', '', 'Poppler is licensed under the GNU GPL. Its corresponding source code, and that of the other', 'libraries copied from Homebrew, is available at the source URL listed for each: the release archive of', 'the version copied into this bundle.', '', 'Harness Slides itself is MIT licensed: see `runtime/LICENSE` and `runtime/NOTICE.md`.', '',
  'This zip also carries Harness Brand and internal company brand assets (`brands/`). They are for use inside', 'the company only: do not share this zip, or anything taken from `brands/`, outside the company.', '',
  ...notices.flatMap(item => [`## ${item.component} ${item.version}`, '', `- License: ${item.license}`, `- Source: ${item.source}`, ...item.files.map(file => `- License text: \`${file}\``), item.files.length ? '' : '- License text: none found in the Homebrew prefix; see the source archive.\n'])].join('\n') + '\n';
writeFileSync(join(payload, 'THIRD_PARTY_NOTICES.md'), noticeText);
writeFileSync(join(stage, 'THIRD_PARTY_NOTICES.md'), noticeText);

writeFileSync(join(payload, 'bundle.json'), JSON.stringify({ schema: 1, name: 'harness-slides-macos-bundle', version, commit, builtAt, arch: 'arm64', node: pins.NODE_VERSION, python: pins.PYTHON_VERSION, gcloud: pins.GCLOUD_VERSION, poppler: poppler.version, popplerFiles: poppler.files, popplerBottles: poppler.bottles, libreoffice: { version: pins.LIBREOFFICE_VERSION, url: pins.LIBREOFFICE_URL, sha256: pins.LIBREOFFICE_SHA256, sizeMB: Number(pins.LIBREOFFICE_SIZE_MB), note: 'Not in the zip: install.sh offers to download it' }, ...brandBundle.manifest }, null, 2) + '\n');
for (const script of ['install.sh', 'uninstall.sh']) { copyFileSync(join(here, script), join(stage, script)); chmodSync(join(stage, script), 0o755); }
writeFileSync(join(stage, 'README.txt'), readFileSync(join(here, 'README-zip.txt'), 'utf8').replaceAll('@VERSION@', version).replaceAll('@FOLDER@', name).replaceAll('@BRAND_IDS@', brandSource.brands.map(b => b.id).join(', ')).replaceAll('@BRAND_NAMES@', brandSource.brands.map(b => b.name).join(', ')));

// The cheat sheet: cheat-sheet/cheat-sheet.html printed to PDF with headless Chrome (HARNESS_CHROME to use another),
// at the zip's top level and in the installed bundle folder. At most two US-Letter pages.
const cheatName = 'Harness Slides Cheat Sheet.pdf';
renderCheatSheet(join(stage, cheatName));
copyFileSync(join(stage, cheatName), join(payload, cheatName));

// No symbolic links in the zip: a folder unzipped on a shared or network drive (a VM's shared folder, a file server)
// can fail to copy them, with "Too many levels of symbolic links". Runs before the self-check, which then proves the
// copies work.
flattenLinks(payload);
// Every binary and library in the zip runs on the oldest macOS the bundle supports.
checkMinMacOS(payload, MIN_MACOS);

// Self-checks on the staged payload, with nothing from this machine on PATH.
log('self-check');
const bare = { HOME: mkdtempSync(join(tmpdir(), 'harness-bundle-home-')), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
for (const [tool, args] of [['node', ['--version']], ['python3', ['--version']], ['gcloud', ['--version']], ['pdftoppm', ['-v']], ['pdfinfo', ['-v']]]) {
  const result = spawnSync(join(payload, 'bin', tool), args, { env: bare, encoding: 'utf8' });
  if (result.status !== 0) fail(`${tool} does not run from the bundle: ${(result.stderr || result.stdout || String(result.error)).split('\n')[0]}`);
  log(`  ${tool}: ${(result.stdout.trim() || result.stderr.trim()).split('\n')[0]}`);
}
for (const file of [...readdirSync(join(vendor, 'poppler', 'bin')).map(f => join(vendor, 'poppler', 'bin', f)), ...readdirSync(join(vendor, 'poppler', 'lib')).map(f => join(vendor, 'poppler', 'lib', f))]) {
  if (/\/opt\/homebrew|\/usr\/local|@@HOMEBREW/.test(run('otool', ['-L', file]) + run('otool', ['-l', file]).split('\n').filter(line => line.includes(' path ')).join('\n'))) fail(`${basename(file)} still refers to Homebrew`);
}
const project = mkdtempSync(join(tmpdir(), 'harness-bundle-project-'));
// Both ways in: the installed SKILL.md names the folder; Harness Brand passes only a project.
for (const args of [['--from-dir', guidance], []]) {
  const started = JSON.parse(execFileSync(join(payload, 'bin', 'node'), [join(runtime, 'scripts/sync-guidance.mjs'), 'start', ...args, '--project', project], { env: bare, encoding: 'utf8' }));
  if (started.freshness !== 'bundled' || started.revision !== commit) fail(`Bundled guidance self-check failed (${args.length ? '--from-dir' : 'default'}).`);
  log(`  guidance start${args.length ? ' --from-dir' : ''}: ${started.freshness} ${started.revision.slice(0, 12)}`);
}
checkBrands(bare);
rmSync(project, { recursive: true, force: true }); rmSync(bare.HOME, { recursive: true, force: true });

// Zip.
const zip = join(out, `${name}.zip`); rmSync(zip, { force: true }); rmSync(zip + '.sha256', { force: true });
run('ditto', ['-c', '-k', '--norsrc', '--keepParent', stage, zip]);
writeFileSync(zip + '.sha256', `${sha256(zip)}  ${basename(zip)}\n`);
if (!options['keep-work']) rmSync(work, { recursive: true, force: true });
log(`built ${zip} (${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB)`);
log('This zip holds internal brand assets: share it inside the company only.');

// Fails the build if any Mach-O file under root needs a newer macOS than floor (its LC_BUILD_VERSION minos, or the
// older LC_VERSION_MIN_MACOSX), so a library built for the build Mac's own macOS cannot slip into the zip.
function checkMinMacOS(root, floor) {
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); } return false; };
  const magic = file => { const fd = openSync(file, 'r'), buf = Buffer.alloc(4); try { readSync(fd, buf, 0, 4, 0); } finally { closeSync(fd); } return buf.toString('hex'); };
  let checked = 0; const tooNew = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!entry.isFile() || statSync(path).size < 4096) continue;
      const kind = magic(path); if (kind !== 'cffaedfe' && kind !== 'cafebabe') continue;
      let out; try { out = run('otool', ['-l', path]); } catch { continue; }
      // Per load command: LC_BUILD_VERSION gives minos (its tool entries also print a "version"), LC_VERSION_MIN_MACOSX gives version.
      const versions = out.split(/^Load command \d+$/m).map(block => (/cmd LC_BUILD_VERSION\b/.test(block) ? /^\s*minos (\d+(?:\.\d+)*)$/m : /cmd LC_VERSION_MIN_MACOSX\b/.test(block) ? /^\s*version (\d+(?:\.\d+)*)$/m : null)?.exec(block)?.[1]).filter(Boolean);
      if (!versions.length) continue;
      checked++;
      const highest = versions.reduce((a, b) => (newer(b, a) ? b : a));
      if (newer(highest, floor)) tooNew.push(`${path.slice(root.length + 1)} (${highest})`);
    }
  };
  walk(root);
  if (tooNew.length) fail(`${tooNew.length} file(s) need a macOS newer than ${floor}: ${tooNew.slice(0, 8).join(', ')}${tooNew.length > 8 ? ', ...' : ''}`);
  log(`macOS ${floor} or later: ${checked} binaries and libraries checked`);
}

// Replaces each symbolic link under root with a copy of the file it names. npm's .bin links are dropped (nothing runs
// them), and so are links to folders inside test fixtures (gcloud's gsutil carries two). Any other link to a folder, or
// to anything outside root, stops the build.
function flattenLinks(root) {
  const realRoot = realpathSync(root);
  let copied = 0, dropped = 0;
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), rel = path.slice(root.length + 1);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!entry.isSymbolicLink()) continue;
      if (/(^|\/)node_modules\/\.bin\//.test(rel)) { rmSync(path); dropped++; continue; }
      let target;
      try { target = realpathSync(path); } catch { fail(`${rel} is a broken link`); }
      if (!target.startsWith(realRoot + '/')) fail(`${rel} links outside the bundle, to ${target}`);
      if (statSync(target).isDirectory()) {
        if (!/(^|\/)tests?\//.test(rel)) fail(`${rel} links to a folder; copy it in the build instead`);
        rmSync(path); dropped++; continue;
      }
      rmSync(path); copyFileSync(target, path); chmodSync(path, statSync(target).mode & 0o7777); copied++;
    }
  };
  walk(root);
  log(`symbolic links: ${copied} replaced by copies, ${dropped} dropped`);
}

// Poppler and every library it loads, from Homebrew's bottles for macOS 15 (arm64_sequoia), pinned with their sha256 in
// poppler-bottles.json. Bottles carry @@HOMEBREW_PREFIX@@ and @@HOMEBREW_CELLAR@@ placeholders in their load paths;
// each one is resolved to the bottle it names, which is fetched on first use. The build Mac's own Homebrew is not used:
// its poppler is built for the build Mac's macOS and need not run on an older one.
function relocatePoppler(target) {
  const formula = 'poppler', lockFile = join(here, 'poppler-bottles.json'), updating = Boolean(options['update-poppler']);
  const lock = existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, 'utf8')) : { schema: 1, tag: 'arm64_sequoia', minMacOS: '15.0', formulae: {} };
  if (lock.schema !== 1 || lock.tag !== 'arm64_sequoia') fail(`${basename(lockFile)}: expected schema 1 and tag arm64_sequoia`);
  const used = {}, cellar = join(work, 'bottles', 'Cellar'); mkdirSync(cellar, { recursive: true });
  const pinFor = name => {
    if (!updating) { const pin = lock.formulae[name]; if (!pin) fail(`${basename(lockFile)} has no bottle for ${name}; run the build with --update-poppler, commit the file and build again.`); return pin; }
    const meta = JSON.parse(run('curl', ['-fsSL', '--retry', '3', `https://formulae.brew.sh/api/formula/${encodeURIComponent(name)}.json`]));
    const file = meta.bottle?.stable?.files?.[lock.tag] ?? meta.bottle?.stable?.files?.all;
    if (!file) fail(`Homebrew has no ${lock.tag} bottle for ${name}`);
    const version = meta.versions.stable + (meta.revision ? `_${meta.revision}` : '');
    return { version, url: file.url, sha256: file.sha256, license: meta.license ?? null, source: meta.urls?.stable?.url ?? null, homepage: meta.homepage ?? null };
  };
  // Fetches, checks and unpacks a bottle into the work Cellar; returns its folder (<Cellar>/<name>/<version>).
  const bottle = name => {
    if (used[name]) return join(cellar, name, used[name].version);
    const pin = pinFor(name), file = join(cache, 'bottles', `${name}-${pin.version}.${lock.tag}.bottle.tar.gz`);
    if (!/^[0-9a-f]{64}$/.test(pin.sha256 ?? '') || !/^https:\/\/ghcr\.io\/v2\/homebrew\/core\//.test(pin.url ?? '')) fail(`${basename(lockFile)}: bad pin for ${name}`);
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true }); log(`download bottle ${name} ${pin.version} (${lock.tag})`);
      run('curl', ['-fL', '--retry', '3', '--silent', '--show-error', '-H', 'Authorization: Bearer QQ==', '-o', file + '.part', pin.url], { stdio: ['ignore', 'inherit', 'inherit'] });
      renameSync(file + '.part', file);
    }
    if (sha256(file) !== pin.sha256) { rmSync(file); fail(`sha256 mismatch for the ${name} bottle (cached copy removed)`); }
    run('tar', ['-xzf', file, '-C', cellar]);
    if (!existsSync(join(cellar, name, pin.version))) fail(`the ${name} bottle does not unpack to ${name}/${pin.version}`);
    used[name] = pin;
    return join(cellar, name, pin.version);
  };
  // A load path or rpath as the bottle wrote it, with Homebrew's placeholders pointing into the work Cellar.
  const unplace = path => path
    .replace(/^@@HOMEBREW_PREFIX@@\/opt\/([^/]+)/, (_, name) => bottle(name))
    .replace(/^@@HOMEBREW_CELLAR@@\/([^/]+)\/[^/]+/, (_, name) => bottle(name))
    .replace(/^@@HOMEBREW_PREFIX@@\/lib\//, () => fail(`a load path under @@HOMEBREW_PREFIX@@/lib (${path}) names no formula`));
  const prefix = bottle(formula);
  const cellarOf = file => { const match = /\/Cellar\/([^/]+)\/([^/]+)\//.exec(file); return match ? { formula: match[1], version: match[2], root: file.slice(0, match.index) + `/Cellar/${match[1]}/${match[2]}` } : null; };
  const binDir = join(target, 'bin'), libDir = join(target, 'lib'); mkdirSync(binDir, { recursive: true }); mkdirSync(libDir, { recursive: true });
  const system = ref => ref.startsWith('/usr/lib/') || ref.startsWith('/System/');
  const loads = file => run('otool', ['-L', file]).split('\n').slice(1).map(line => line.trim().replace(/ \(compatibility.*$/, '')).filter(Boolean);
  const ownId = file => run('otool', ['-D', file]).split('\n')[1]?.trim();
  const rpaths = file => { const lines = run('otool', ['-l', file]).split('\n'), found = []; lines.forEach((line, i) => { if (line.trim() === 'cmd LC_RPATH') { const path = lines.slice(i + 1, i + 4).map(l => /^\s*path (.*) \(offset/.exec(l)).find(Boolean); if (path) found.push(path[1]); } }); return found; };
  const libs = new Map(), queue = [], formulas = new Map();
  for (const tool of ['pdftoppm', 'pdfinfo']) {
    const source = realpathSync(join(prefix, 'bin', tool));
    if (run('lipo', ['-archs', source]).trim() !== 'arm64') fail(`${source} is not an arm64-only binary`);
    const dest = join(binDir, tool); copyFileSync(source, dest);
    queue.push({ source, dest, exe: source });
  }
  const jobs = [];
  while (queue.length) {
    const item = queue.shift(), loaderDir = dirname(item.source), exeDir = dirname(item.exe), self = ownId(item.source);
    const searched = [...rpaths(item.source), ...rpaths(item.exe)].map(r => unplace(r).replace('@loader_path', loaderDir).replace('@executable_path', exeDir));
    const changes = [];
    for (const ref of loads(item.source)) {
      if (ref === self || system(ref)) continue;
      let resolved;
      if (ref.startsWith('@loader_path/')) resolved = join(loaderDir, ref.slice(13));
      else if (ref.startsWith('@executable_path/')) resolved = join(exeDir, ref.slice(17));
      else if (ref.startsWith('@rpath/')) resolved = searched.map(r => join(r, ref.slice(7))).find(existsSync);
      else resolved = unplace(ref);
      if (!resolved || !existsSync(resolved)) fail(`cannot resolve ${ref} for ${basename(item.source)}`);
      const real = realpathSync(resolved), lib = basename(ref);
      if (libs.has(lib) && libs.get(lib) !== real) fail(`two different libraries named ${lib}`);
      const fromBin = item.dest.startsWith(binDir + '/');
      changes.push([ref, fromBin ? `@loader_path/../lib/${lib}` : `@loader_path/${lib}`]);
      if (!libs.has(lib)) { libs.set(lib, real); const dest = join(libDir, lib); copyFileSync(real, dest); queue.push({ source: real, dest, exe: item.exe }); }
    }
    jobs.push({ ...item, changes, rpaths: rpaths(item.source), isLib: item.dest.startsWith(libDir + '/') });
  }
  for (const job of jobs) {
    chmodSync(job.dest, 0o755);
    const args = [];
    for (const [from, to] of job.changes) args.push('-change', from, to);
    if (job.isLib) args.push('-id', `@loader_path/${basename(job.dest)}`);
    for (const r of [...new Set(job.rpaths)]) args.push('-delete_rpath', r);
    if (args.length) run('install_name_tool', [...args, job.dest]);
    run('codesign', ['-f', '-s', '-', job.dest]);
    if (!job.isLib) chmodSync(job.dest, 0o755); else chmodSync(job.dest, 0o644);
    const from = cellarOf(job.source); if (from && !formulas.has(from.formula)) formulas.set(from.formula, from);
  }
  log(`poppler: ${jobs.length - 2} libraries from ${formulas.size} Homebrew bottles (${lock.tag})`);
  // What was shipped, after relocation and signing: bin/<tool> and lib/<dylib> with their sha256.
  const files = Object.fromEntries(jobs.map(job => [job.dest.slice(target.length + 1), sha256(job.dest)]).sort(([a], [b]) => a.localeCompare(b)));
  // Fontconfig would look for its configuration under Homebrew; the wrappers point it here instead.
  mkdirSync(join(target, 'etc', 'fonts'), { recursive: true });
  writeFileSync(join(target, 'etc', 'fonts', 'fonts.conf'), `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n<!-- Harness Slides bundle: macOS font folders for Poppler's font substitution. -->\n<fontconfig>\n  <dir>/System/Library/Fonts</dir>\n  <dir>/Library/Fonts</dir>\n  <dir>~/Library/Fonts</dir>\n  <cachedir>~/Library/Caches/Harness Slides Bundle/fontconfig</cachedir>\n</fontconfig>\n`);
  // Notices name each bottle's upstream source as Homebrew recorded it in the pin.
  const notices = [...formulas.values()].sort((a, b) => (a.formula === formula ? -1 : b.formula === formula ? 1 : a.formula.localeCompare(b.formula))).map(from => {
    const pin = used[from.formula] ?? {};
    const files = readdirSync(from.root).filter(file => /^(copying|licen[cs]e|copyright|notice|lgpl|gpl|mpl|cpl)/i.test(file) && statSync(join(from.root, file)).isFile()).map(file => join(from.root, file));
    return { formula: from.formula, component: from.formula === formula ? 'Poppler (pdftoppm, pdfinfo)' : `${from.formula} (library used by Poppler)`, version: from.version, license: pin.license ?? 'see source', source: pin.source ?? pin.homepage ?? `https://formulae.brew.sh/formula/${from.formula}`, files };
  });
  // Pins only what this build used: the formulas whose bottles supplied a shipped file.
  const pinned = Object.fromEntries([...formulas.keys()].sort().map(name => [name, used[name]]));
  if (updating) { writeFileSync(lockFile, JSON.stringify({ ...lock, formulae: pinned }, null, 2) + '\n'); log(`wrote ${basename(lockFile)}: ${Object.keys(pinned).length} bottles; commit it and build again`); }
  return { version: formulas.get(formula)?.version ?? 'unknown', notices, files, bottles: { tag: lock.tag, minMacOS: lock.minMacOS, formulae: Object.fromEntries(Object.entries(pinned).map(([name, pin]) => [name, { version: pin.version, sha256: pin.sha256 }])) } };
}

// The Harness Brand release and brands folder to bundle: --harness-brand (default: the installed one) and --brand-data
// (default: the folder that Harness Brand reports). The brands folder is only read; the zip gets a trimmed copy.
function findBrandSources() {
  const given = options['harness-brand'] ?? join(homedir(), 'Library', 'Application Support', 'Harness Brand', 'current');
  if (!existsSync(given)) fail(`No Harness Brand at ${given}. The zip always includes Harness Brand: install it on this Mac, or give --harness-brand DIR (a Harness Brand release folder).`);
  const hb = realpathSync(resolve(given));
  const hbPkg = (() => { try { return JSON.parse(readFileSync(join(hb, 'package.json'), 'utf8')); } catch { return null; } })();
  if (hbPkg?.name !== 'harness-brand' || !/^\d+\.\d+\.\d+$/.test(String(hbPkg.version))) fail(`${hb} is not a Harness Brand release (package.json).`);
  for (const file of ['SKILL.md', 'scripts/harness-brand.mjs', 'scripts/install-mac.mjs', 'rebrand/setup.sh', 'rebrand/requirements.txt']) if (!existsSync(join(hb, file))) fail(`${hb} has no ${file}.`);
  let data = options['brand-data'];
  if (!data) {
    try { data = JSON.parse(run(process.execPath, [join(hb, 'scripts', 'harness-brand.mjs'), 'data', '--json'])).folder; } catch (error) { fail(`Could not ask Harness Brand for its brands folder: ${String(error.stderr || error.message).split('\n')[0]}. Give --brand-data DIR.`); }
    if (!data) fail('Harness Brand has no brands folder configured, and the zip always includes the brands. Give --brand-data DIR (the folder holding <brand>/pack/).');
  }
  data = realpathSync(resolve(data));
  if (data === repo || data.startsWith(repo + '/')) fail('The brands folder must not be inside this repository.');
  const brands = readdirSync(data).filter(id => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && id !== 'icon-libraries' && existsSync(join(data, id, 'pack', 'brand.json'))).sort().map(id => {
    let shortcut = null;
    try { const entry = JSON.parse(readFileSync(join(data, id, 'rebrand', 'entry.json'), 'utf8')); shortcut = entry.skill ?? null; } catch { /* no rebranding shortcut */ }
    if (shortcut !== null && !/^[a-z0-9][a-z0-9-]{0,63}-brand$/.test(shortcut)) fail(`${id}/rebrand/entry.json names an invalid shortcut skill.`);
    let name = id;
    try { name = JSON.parse(readFileSync(join(data, id, 'pack', 'brand.json'), 'utf8')).name || id; } catch { /* the id stands in */ }
    return { id, shortcut, name };
  });
  if (!brands.length) fail(`${data} holds no brand packs (<brand>/pack/brand.json).`);
  if (!existsSync(join(data, 'icon-libraries'))) fail(`${data} has no icon-libraries/.`);
  const git = (...args) => { try { return run('git', ['-C', data, ...args]).trim(); } catch { return null; } };
  const head = git('rev-parse', 'HEAD'), dirty = head ? Boolean(git('status', '--porcelain')) : null;
  const dataVersion = existsSync(join(data, 'VERSION')) ? readFileSync(join(data, 'VERSION'), 'utf8').trim() : null;
  log(`Harness Brand ${hbPkg.version} from ${hb}; brands ${brands.map(b => b.id).join(', ')} from ${data}${head ? ` (${head.slice(0, 12)}${dirty ? ', with uncommitted changes' : ''})` : ''}`);
  if (dirty) log('WARNING: the brands folder has uncommitted changes; the zip carries the files as they are now.');
  return { hb, hbVersion: hbPkg.version, data, dataVersion, head, dirty, brands };
}

// Copies Harness Brand (without its installed rebranding runtime, snapshots and generated shortcuts, which the
// installer makes again on the colleague's Mac), the brand packs and the wheels into the payload.
function stageBrands() {
  const { hb, data, brands } = brandSource;
  const skipped = new Set(['.git', '.DS_Store', '__pycache__', 'node_modules']);
  const copyTree = (from, to, extraSkip = () => false) => cpSync(from, to, { recursive: true, filter: path => {
    const part = basename(path);
    if (skipped.has(part) || extraSkip(path)) return false;
    if (lstatSync(path).isSymbolicLink()) fail(`${path} is a link; the bundle copies regular files only.`);
    return true;
  } });
  // Harness Brand: everything but rebrand/.venv, rebrand/.state, rebrand/runs, brand-skills/ and tests/.
  const hbTarget = join(payload, 'harness-brand');
  const hbSkip = path => [join(hb, 'rebrand', '.venv'), join(hb, 'rebrand', '.state'), join(hb, 'rebrand', 'runs'), join(hb, 'brand-skills'), join(hb, 'tests')].includes(path);
  copyTree(hb, hbTarget, hbSkip);
  // The brands: each brand's pack/, rebrand/, apply-brand/ and sources/ (pack check verifies the sealed sources), the
  // shared icon libraries, README.md and VERSION. Not the brands repository's .git, docs/ or scripts/.
  const brandsTarget = join(payload, 'brands');
  mkdirSync(brandsTarget, { recursive: true });
  for (const { id } of brands) for (const part of ['pack', 'rebrand', 'apply-brand', 'sources']) if (existsSync(join(data, id, part))) copyTree(join(data, id, part), join(brandsTarget, id, part));
  copyTree(join(data, 'icon-libraries'), join(brandsTarget, 'icon-libraries'));
  for (const file of ['README.md', 'VERSION']) if (existsSync(join(data, file))) copyFileSync(join(data, file), join(brandsTarget, file));
  // The names of the brand shortcut skills, for install.sh to check before it changes anything (plain text: it reads
  // this before the bundled node may run).
  const shortcuts = brands.map(b => b.shortcut).filter(Boolean);
  writeFileSync(join(payload, 'brand-shortcuts.txt'), shortcuts.join('\n') + '\n');
  // The installer's helper that points Harness Brand's commands at the bundled tools.
  mkdirSync(join(payload, 'installer'), { recursive: true });
  copyFileSync(join(here, 'rewrite-harness-brand.mjs'), join(payload, 'installer', 'rewrite-harness-brand.mjs'));

  // Wheels for the rebranding runtime, downloaded with the bundled Python 3.12 for macOS arm64, binary only.
  const wheels = join(payload, 'wheels');
  mkdirSync(wheels, { recursive: true });
  log('pip download (bundled python 3.12, macOS arm64 wheels)');
  run(join(vendor, 'python', 'bin', 'python3'), ['-m', 'pip', 'download', '--no-cache-dir', '--disable-pip-version-check', '--only-binary=:all:', '--platform', 'macosx_11_0_arm64', '--python-version', '3.12', '--implementation', 'cp', '--abi', 'cp312', '-r', join(hbTarget, 'rebrand', 'requirements.txt'), '-d', wheels],
    { env: { ...networkEnv, HOME: work, PIP_CONFIG_FILE: '/dev/null', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const wheelFiles = {};
  for (const file of readdirSync(wheels).sort()) {
    if (!/\.whl$/.test(file)) fail(`pip download left ${file}, which is not a wheel.`);
    if (!/-(cp312|py3|py2\.py3)-(cp312|none|abi3)-(macosx_\d+_\d+_(arm64|universal2)|any)\.whl$/.test(file)) fail(`${file} is not a cp312 macOS arm64 or pure-Python wheel.`);
    wheelFiles[file] = sha256(join(wheels, file));
  }
  log(`  ${Object.keys(wheelFiles).length} wheels: ${Object.keys(wheelFiles).join(', ')}`);
  // Notices: Harness Brand, the brand assets, and each wheel's declared license (its text is inside the wheel).
  const notices = [
    { component: 'Harness Brand', version: brandSource.hbVersion, license: 'see the Harness Brand repository; installed from `harness-brand/`', source: 'https://github.com/dbbaskette/harness-brand-skill', files: [] },
    { component: 'Brand packs (internal company brand assets)', version: brandSource.dataVersion ?? brandSource.head?.slice(0, 12) ?? 'unversioned', license: 'Proprietary. For use inside the company only; not for distribution', source: 'the maintainer\'s brands folder', files: [] },
    ...Object.keys(wheelFiles).map(file => {
      const meta = run('unzip', ['-p', join(wheels, file), '*.dist-info/METADATA']);
      const field = key => meta.split('\n').find(line => line.startsWith(key + ': '))?.slice(key.length + 2).trim();
      const classifier = meta.split('\n').filter(line => line.startsWith('Classifier: License ::')).map(line => line.split(' :: ').pop()).join(', ');
      const license = field('License-Expression') || (field('License') && field('License').length < 80 ? field('License') : '') || classifier || 'see the wheel';
      return { component: `${field('Name')} (Python package for Harness Brand rebranding)`, version: field('Version'), license, source: `https://pypi.org/project/${field('Name')}/${field('Version')}/`, files: [], note: `wheels/${file}` };
    }),
  ];
  for (const item of notices) if (item.note) item.license += `; license text inside \`${item.note}\` (.dist-info)`;
  return {
    notices: notices.map(({ note, ...item }) => item),
    manifest: {
      harnessBrand: { version: brandSource.hbVersion, sourceFolder: basename(hb) },
      brands: { ids: brands.map(b => b.id), shortcuts, version: brandSource.dataVersion, commit: brandSource.head, uncommittedChanges: brandSource.dirty },
      wheels: wheelFiles,
    },
  };
}

// The bundled Harness Brand runs with the bundled node, finds every brand usable, and its rebranding runtime installs
// from the bundled wheels alone.
function checkBrands(bare) {
  const hbCli = join(payload, 'harness-brand', 'scripts', 'harness-brand.mjs');
  const hb = args => execFileSync(join(payload, 'bin', 'node'), [hbCli, '--data', join(payload, 'brands'), ...args], { env: bare, encoding: 'utf8' });
  if (hb(['version']).trim() !== `Harness Brand ${brandSource.hbVersion}`) fail('The bundled Harness Brand does not run.');
  const report = JSON.parse(hb(['data', '--json']));
  const expected = brandSource.brands.map(b => b.id);
  if (report.unusable?.length || JSON.stringify(report.usable) !== JSON.stringify(expected)) fail(`Bundled brands are not all usable: ${JSON.stringify(report)}`);
  log(`  harness-brand: ${expected.join(', ')} usable`);
  const venv = mkdtempSync(join(tmpdir(), 'harness-bundle-venv-'));
  try {
    run(join(payload, 'bin', 'python3'), ['-m', 'venv', join(venv, 'v')], { env: bare });
    run(join(venv, 'v', 'bin', 'python3'), ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', join(payload, 'harness-brand', 'rebrand', 'requirements.txt')], { env: { ...bare, PIP_NO_INDEX: '1', PIP_FIND_LINKS: join(payload, 'wheels'), PIP_NO_CACHE_DIR: '1', PIP_CONFIG_FILE: '/dev/null' } });
    run(join(venv, 'v', 'bin', 'python3'), ['-c', 'import pptx, docx, lxml.etree, PIL.Image'], { env: bare });
  } catch (error) { fail(`The rebranding runtime does not install offline from the bundled wheels: ${String(error.stderr || error.message).split('\n').slice(-3).join(' ')}`); }
  finally { rmSync(venv, { recursive: true, force: true }); }
  log('  rebranding runtime: installs offline from the bundled wheels');
}

function renderCheatSheet(pdf) {
  const chrome = process.env.HARNESS_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!existsSync(chrome)) fail(`Google Chrome is needed to print the cheat sheet and was not found at ${chrome}. Install it, or set HARNESS_CHROME to a Chrome or Chromium binary.`);
  const html = join(work, 'cheat-sheet.html'), profile = join(work, 'chrome-profile');
  writeFileSync(html, readFileSync(join(here, 'cheat-sheet', 'cheat-sheet.html'), 'utf8').replaceAll('@VERSION@', version).replaceAll('@BRAND_NAMES@', brandSource.brands.map(b => b.name).join(', ')));
  const result = spawnSync(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-pdf-header-footer', `--user-data-dir=${profile}`, `--print-to-pdf=${pdf}`, pathToFileURL(html).href], { encoding: 'utf8', timeout: 120000 });
  if (!existsSync(pdf) || statSync(pdf).size < 1000) fail(`Chrome did not print the cheat sheet: ${(result.stderr || String(result.error || '')).split('\n').filter(Boolean).slice(-2).join(' ')}`);
  const pages = Number(/Pages:\s+(\d+)/.exec(run(join(payload, 'bin', 'pdfinfo'), [pdf], { env: { HOME: work, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } }))?.[1]);
  if (!(pages >= 1 && pages <= 2)) fail(`The cheat sheet prints on ${pages} pages; it must fit on two. Tighten cheat-sheet/cheat-sheet.html.`);
  log(`cheat sheet: ${pages} pages, ${(statSync(pdf).size / 1024).toFixed(0)} KB`);
}
