#!/usr/bin/env node
// Builds dist/harness-slides-macos-arm64-<version>.zip: Harness Slides plus Node, Python, Google Cloud CLI and Poppler,
// for Apple Silicon Macs. Maintainer-run, on an Apple Silicon Mac with Homebrew poppler installed. See README.md here.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, readdirSync, realpathSync, copyFileSync, chmodSync, statSync, mkdtempSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..');
const { values: options } = parseArgs({ options: { out: { type: 'string' }, cache: { type: 'string' }, 'keep-work': { type: 'boolean' }, help: { type: 'boolean' } } });
if (options.help) {
  console.log('Usage: node tools/bundle-macos/build.mjs [--out DIR] [--cache DIR] [--keep-work]\nBuilds the Apple Silicon macOS zip from the committed HEAD. Default output: dist/.');
  process.exit(0);
}
const out = resolve(options.out ?? join(repo, 'dist')), cache = resolve(options.cache ?? join(out, '.cache'));
const log = message => console.log(`[bundle] ${message}`);
const fail = message => { console.error(`[bundle] ERROR: ${message}`); process.exit(1); };
const run = (command, args, opts = {}) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

if (process.platform !== 'darwin' || process.arch !== 'arm64') fail('Build on an Apple Silicon Mac (darwin arm64).');

// Pins.
const pins = Object.fromEntries(readFileSync(join(here, 'versions.env'), 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)]; }));
for (const key of ['NODE_VERSION', 'NODE_URL', 'NODE_SHASUMS_URL', 'NODE_SHA256', 'PYTHON_VERSION', 'PYTHON_URL', 'PYTHON_SHASUMS_URL', 'PYTHON_SHA256', 'GCLOUD_VERSION', 'GCLOUD_URL', 'GCLOUD_SHA256', 'POPPLER_FORMULA', 'POPPLER_VERSION']) if (!pins[key]) fail(`versions.env is missing ${key}`);

// The zip is built from the committed tree, so it matches the revision it records.
const commit = run('git', ['-C', repo, 'rev-parse', 'HEAD']).trim();
if (run('git', ['-C', repo, 'status', '--porcelain']).trim()) log('WARNING: uncommitted changes are not included; the zip is built from HEAD ' + commit.slice(0, 12));
const pkg = JSON.parse(run('git', ['-C', repo, 'show', 'HEAD:package.json']));
const version = pkg.version, name = `harness-slides-macos-arm64-${version}`;
// The recorded build time is the source's, so rebuilding the same commit records the same bundle.json.
const epoch = process.env.SOURCE_DATE_EPOCH ?? run('git', ['-C', repo, 'show', '-s', '--format=%ct', 'HEAD']).trim();
if (!/^\d+$/.test(epoch)) fail('SOURCE_DATE_EPOCH must be whole seconds since 1970.');
const builtAt = new Date(Number(epoch) * 1000).toISOString();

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
const runtime = join(payload, 'runtime'), guidance = join(payload, 'guidance');
const archive = (paths, into) => { mkdirSync(into, { recursive: true }); execFileSync('/bin/bash', ['-c', 'set -euo pipefail; repo="$1"; into="$2"; shift 2; git -C "$repo" archive --format=tar HEAD -- "$@" | tar -xf - -C "$into"', 'bash', repo, into, ...paths], { stdio: 'inherit' }); };
archive(['SKILL.md', 'LICENSE', 'NOTICE.md', 'package.json', 'package-lock.json', 'bootstrap', 'guidance', 'references', 'scripts', 'examples'], runtime);
writeFileSync(join(runtime, 'SKILL.md'), readFileSync(join(here, 'SKILL.md.template'), 'utf8').replaceAll('@VERSION@', version).replaceAll('@REVISION@', commit.slice(0, 12)));
log('npm ci --omit=dev --ignore-scripts (bundled node)');
// npm gets a clean environment, keeping only how this machine reaches the network (proxy and certificate settings).
const networkEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|ssl_cert_file|ssl_cert_dir)$/i.test(key)));
const npmrc = join(work, 'npmrc'); writeFileSync(npmrc, '');
run(nodeBin, [join(nodeHome, 'lib/node_modules/npm/bin/npm-cli.js'), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--cache', join(work, 'npm-cache'), '--userconfig', npmrc], { cwd: runtime, env: { ...networkEnv, HOME: work, PATH: `${join(nodeHome, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin` }, stdio: ['ignore', 'inherit', 'inherit'] });

// Guidance pinned to this zip: the full entry and references of the same commit, read offline by sync-guidance start --from-dir.
archive(['SKILL.md', 'references', 'guidance'], guidance);
writeFileSync(join(guidance, 'guidance-source.json'), JSON.stringify({ schema: 1, skill: 'harness-slides', revision: commit }, null, 2) + '\n');

// Poppler: pdftoppm and pdfinfo with every non-system library, made relative to themselves and re-signed.
const poppler = relocatePoppler(join(vendor, 'poppler'));

// Wrappers.
for (const file of readdirSync(join(here, 'wrappers'))) { copyFileSync(join(here, 'wrappers', file), join(payload, 'bin', file)); chmodSync(join(payload, 'bin', file), file === 'env.sh' ? 0o644 : 0o755); }

// Licenses and notices.
const python = { license: join(vendor, 'python', 'lib', 'python3.12', 'LICENSE.txt') };
if (!existsSync(python.license)) fail('Python license file not found in the python-build-standalone archive.');
const copyLicense = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); return to.slice(payload.length + 1); };
const notices = [
  { component: 'Node.js', version: pins.NODE_VERSION, license: 'MIT (and the bundled dependency licenses listed in the file)', source: `https://nodejs.org/dist/v${pins.NODE_VERSION}/`, files: [copyLicense(join(vendor, 'node', 'LICENSE'), join(licenses, 'node', 'LICENSE'))] },
  { component: 'Python (python-build-standalone)', version: pins.PYTHON_VERSION, license: 'PSF-2.0; the build also links third-party libraries (OpenSSL, SQLite, libffi, xz, zlib, bzip2, ncurses, readline/libedit, Tcl/Tk), documented at https://gregoryszorc.com/docs/python-build-standalone/main/running.html#licensing', source: 'https://github.com/astral-sh/python-build-standalone', files: [copyLicense(python.license, join(licenses, 'python', 'LICENSE.txt'))] },
  { component: 'Google Cloud CLI', version: pins.GCLOUD_VERSION, license: 'Apache-2.0 and the component licenses in the file', source: 'https://cloud.google.com/sdk', files: [copyLicense(join(vendor, 'gcloud', 'LICENSE'), join(licenses, 'gcloud', 'LICENSE'))] },
  ...poppler.notices.map(item => ({ ...item, files: item.files.map(file => copyLicense(file, join(licenses, 'poppler', item.formula, basename(file)))) })),
];
const noticeText = ['# Third-party notices', '', `Harness Slides ${version} for macOS (Apple Silicon) includes the software below. Each`, 'component keeps its own license; the license texts are in `licenses/` inside the installed bundle', '(`~/Library/Application Support/Harness Slides Bundle/licenses/`) and in `payload/licenses/` in this zip.', '', 'Poppler is licensed under the GNU GPL. Its corresponding source code, and that of the other', 'libraries copied from Homebrew, is available at the source URL listed for each: the release archive of', 'the version copied into this bundle.', '', 'Harness Slides itself is MIT licensed: see `runtime/LICENSE` and `runtime/NOTICE.md`.', '',
  ...notices.flatMap(item => [`## ${item.component} ${item.version}`, '', `- License: ${item.license}`, `- Source: ${item.source}`, ...item.files.map(file => `- License text: \`${file}\``), item.files.length ? '' : '- License text: none found in the Homebrew prefix; see the source archive.\n'])].join('\n') + '\n';
writeFileSync(join(payload, 'THIRD_PARTY_NOTICES.md'), noticeText);
writeFileSync(join(stage, 'THIRD_PARTY_NOTICES.md'), noticeText);

writeFileSync(join(payload, 'bundle.json'), JSON.stringify({ schema: 1, name: 'harness-slides-macos-bundle', version, commit, builtAt, arch: 'arm64', node: pins.NODE_VERSION, python: pins.PYTHON_VERSION, gcloud: pins.GCLOUD_VERSION, poppler: poppler.version, popplerFiles: poppler.files }, null, 2) + '\n');
copyFileSync(join(here, 'install.sh'), join(stage, 'install.sh')); chmodSync(join(stage, 'install.sh'), 0o755);
writeFileSync(join(stage, 'README.txt'), readFileSync(join(here, 'README-zip.txt'), 'utf8').replaceAll('@VERSION@', version));

// Self-checks on the staged payload, with nothing from this machine on PATH.
log('self-check');
const bare = { HOME: mkdtempSync(join(tmpdir(), 'harness-bundle-home-')), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
for (const [tool, args] of [['node', ['--version']], ['python3', ['--version']], ['gcloud', ['--version']], ['pdftoppm', ['-v']], ['pdfinfo', ['-v']]]) {
  const result = spawnSync(join(payload, 'bin', tool), args, { env: bare, encoding: 'utf8' });
  if (result.status !== 0) fail(`${tool} does not run from the bundle: ${(result.stderr || result.stdout || String(result.error)).split('\n')[0]}`);
  log(`  ${tool}: ${(result.stdout.trim() || result.stderr.trim()).split('\n')[0]}`);
}
for (const file of [...readdirSync(join(vendor, 'poppler', 'bin')).map(f => join(vendor, 'poppler', 'bin', f)), ...readdirSync(join(vendor, 'poppler', 'lib')).map(f => join(vendor, 'poppler', 'lib', f))]) {
  if (/\/opt\/homebrew|\/usr\/local/.test(run('otool', ['-L', file]) + run('otool', ['-l', file]).split('\n').filter(line => line.includes(' path ')).join('\n'))) fail(`${basename(file)} still refers to Homebrew`);
}
const project = mkdtempSync(join(tmpdir(), 'harness-bundle-project-'));
const started = JSON.parse(execFileSync(join(payload, 'bin', 'node'), [join(runtime, 'scripts/sync-guidance.mjs'), 'start', '--from-dir', guidance, '--project', project], { env: bare, encoding: 'utf8' }));
if (started.freshness !== 'bundled' || started.revision !== commit) fail('Bundled guidance self-check failed.');
log(`  guidance start: ${started.freshness} ${started.revision.slice(0, 12)}`);
rmSync(project, { recursive: true, force: true }); rmSync(bare.HOME, { recursive: true, force: true });

// Zip.
const zip = join(out, `${name}.zip`); rmSync(zip, { force: true });
run('ditto', ['-c', '-k', '--norsrc', '--keepParent', stage, zip]);
writeFileSync(zip + '.sha256', `${sha256(zip)}  ${basename(zip)}\n`);
if (!options['keep-work']) rmSync(work, { recursive: true, force: true });
log(`built ${zip} (${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB)`);

function relocatePoppler(target) {
  const formula = pins.POPPLER_FORMULA;
  let prefix;
  try { prefix = run('brew', ['--prefix', formula], { env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ANALYTICS: '1' } }).trim(); } catch { fail(`Homebrew ${formula} is required: brew install ${formula}`); }
  const pinned = realpathSync(prefix).split('/').pop();
  if (pinned !== pins.POPPLER_VERSION) fail(`Homebrew has ${formula} ${pinned}, but versions.env pins POPPLER_VERSION=${pins.POPPLER_VERSION}. Install the pinned version, or set POPPLER_VERSION=${pinned} in tools/bundle-macos/versions.env after checking the new release, then rebuild.`);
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
    const searched = [...rpaths(item.source), ...rpaths(item.exe)].map(r => r.replace('@loader_path', loaderDir).replace('@executable_path', exeDir));
    const changes = [];
    for (const ref of loads(item.source)) {
      if (ref === self || system(ref)) continue;
      let resolved;
      if (ref.startsWith('@loader_path/')) resolved = join(loaderDir, ref.slice(13));
      else if (ref.startsWith('@executable_path/')) resolved = join(exeDir, ref.slice(17));
      else if (ref.startsWith('@rpath/')) resolved = searched.map(r => join(r, ref.slice(7))).find(existsSync);
      else resolved = ref;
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
    const cellar = cellarOf(job.source); if (cellar && !formulas.has(cellar.formula)) formulas.set(cellar.formula, cellar);
  }
  log(`poppler: ${jobs.length - 2} libraries from ${formulas.size} Homebrew formulae`);
  // What was shipped, after relocation and signing: bin/<tool> and lib/<dylib> with their sha256.
  const files = Object.fromEntries(jobs.map(job => [job.dest.slice(target.length + 1), sha256(job.dest)]).sort(([a], [b]) => a.localeCompare(b)));
  // Fontconfig would look for its configuration under Homebrew; the wrappers point it here instead.
  mkdirSync(join(target, 'etc', 'fonts'), { recursive: true });
  writeFileSync(join(target, 'etc', 'fonts', 'fonts.conf'), `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n<!-- Harness Slides bundle: macOS font folders for Poppler's font substitution. -->\n<fontconfig>\n  <dir>/System/Library/Fonts</dir>\n  <dir>/Library/Fonts</dir>\n  <dir>~/Library/Fonts</dir>\n  <cachedir>~/Library/Caches/Harness Slides Bundle/fontconfig</cachedir>\n</fontconfig>\n`);
  // brew may print the data and still exit non-zero when it cannot refresh its API cache; the printed data is what is used.
  const brewEnv = { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ANALYTICS: '1', HOMEBREW_NO_ENV_HINTS: '1' };
  let info = [];
  try { info = JSON.parse(run('brew', ['info', '--json=v2', '--formula', ...formulas.keys()], { env: brewEnv })).formulae; }
  catch (error) { try { info = JSON.parse(error.stdout).formulae; } catch { log('WARNING: brew info gave no formula data; notices link to formulae.brew.sh instead'); } }
  const notices = [...formulas.values()].sort((a, b) => (a.formula === formula ? -1 : b.formula === formula ? 1 : a.formula.localeCompare(b.formula))).map(cellar => {
    const meta = info.find(f => f.name === cellar.formula || f.full_name === cellar.formula) ?? {};
    const files = readdirSync(cellar.root).filter(file => /^(copying|licen[cs]e|copyright|notice|lgpl|gpl|mpl|cpl)/i.test(file) && statSync(join(cellar.root, file)).isFile()).map(file => join(cellar.root, file));
    return { formula: cellar.formula, component: cellar.formula === formula ? 'Poppler (pdftoppm, pdfinfo)' : `${cellar.formula} (library used by Poppler)`, version: cellar.version, license: meta.license ?? 'see source', source: sourceFor(meta, cellar), files };
  });
  return { version: formulas.get(formula)?.version ?? 'unknown', notices, files };
}
// Homebrew describes its current formula, which can be newer than the build installed here. Then the archive URL is
// rewritten to the installed version (also in underscore form, as NSS writes it) and labeled as derived.
function sourceFor(meta, cellar) {
  const url = meta.urls?.stable?.url, current = meta.versions?.stable, installed = cellar.version.replace(/_\d+$/, '');
  if (!url || !current) return `https://formulae.brew.sh/formula/${cellar.formula}`;
  if (current === installed) return url;
  const derived = url.split(current).join(installed).split(current.replaceAll('.', '_')).join(installed.replaceAll('.', '_'));
  return `${derived} (derived from Homebrew's formula for ${current}; project home: ${meta.homepage ?? 'see formulae.brew.sh'})`;
}
