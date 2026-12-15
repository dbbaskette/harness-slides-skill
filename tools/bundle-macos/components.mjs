// The payload's components, the units install.sh replaces on an upgrade: build.mjs records a digest of each in
// bundle.json, and install.sh asks which of them to copy:
//
//   node components.mjs plan <installed bundle.json> <new bundle.json> <installed folder> [component that does not run...]
//   node components.mjs same <installed bundle.json> <installed folder> <component>     exit 0: still as installed
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const passing = new Set(['__pycache__', '.DS_Store']);

// A sha256 over a file or folder's sorted relative paths, each file's executable bit, size and contents, with its file
// count and size. Bytecode Python wrote and .DS_Store are not counted (the build ships neither).
export function componentDigest(base) {
  const hash = createHash('sha256'); let files = 0, bytes = 0;
  const add = (path, name) => {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) throw new Error(`${path} is a link; components hold regular files only.`);
    if (st.isDirectory()) { hash.update(`d ${name}\0`); for (const child of readdirSync(path).sort()) if (!passing.has(child)) add(join(path, child), name ? `${name}/${child}` : child); return; }
    hash.update(`f ${name}\0${st.mode & 0o111 ? 'x' : '-'}\0${st.size}\0`); hash.update(readFileSync(path)); files++; bytes += st.size;
  };
  add(base, '');
  return { sha256: hash.digest('hex'), files, bytes };
}

// Each entry of the payload, except bundle.json (written last by the install) and vendor/, whose tools (node, python,
// gcloud, poppler) are components of their own.
export function componentDigests(root) {
  const entries = readdirSync(root).filter(name => name !== 'bundle.json' && name !== 'vendor').concat(readdirSync(join(root, 'vendor')).map(name => `vendor/${name}`)).sort();
  const result = {};
  for (const rel of entries) {
    result[rel] = componentDigest(join(root, rel));
    // install.sh fills in runtime/SKILL.md (@BUNDLE@), so its size on disk differs from the zip's: listed apart, for
    // the check that a reused component is still as installed.
    if (rel === 'runtime') result[rel].rewritten = { 'SKILL.md': statSync(join(root, rel, 'SKILL.md')).size };
  }
  return result;
}

const valid = c => c && typeof c === 'object' && !Array.isArray(c) && Object.entries(c).every(([p, v]) => /^(vendor\/)?[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(p) && !p.includes('..') && v && /^[0-9a-f]{64}$/.test(v.sha256) && Number.isInteger(v.bytes) && Number.isInteger(v.files));

// Whether the installed copy still has the files and bytes the installed bundle.json records; a file install.sh rewrote
// counts but its size does not.
function intact(root, recorded) {
  const rewritten = recorded.rewritten || {};
  let files = 0, bytes = 0;
  const walk = (path, rel) => {
    const st = lstatSync(path);
    if (st.isDirectory()) { for (const name of readdirSync(path)) if (!passing.has(name)) walk(join(path, name), rel ? `${rel}/${name}` : name); return; }
    files++; if (!(rel in rewritten)) bytes += st.size;
  };
  try { walk(root, ''); } catch { return false; }
  return files === recorded.files && bytes === recorded.bytes - Object.values(rewritten).reduce((a, b) => a + b, 0);
}

// One [action, bytes, component, why] per component: reuse, copy (with why) or remove; null when either side has no
// usable digests, so everything is copied.
export function planUpgrade(was, now, dest, broken = []) {
  if (!valid(was) || !valid(now)) return null;
  const steps = Object.entries(now).map(([p, v]) => {
    const why = !was[p] ? 'new' : was[p].sha256 !== v.sha256 ? 'changed' : !existsSync(join(dest, p)) ? 'missing' : !intact(join(dest, p), was[p]) ? 'changed on disk' : broken.includes(p) ? 'does not run' : '';
    return [why ? 'copy' : 'reuse', v.bytes, p, why];
  });
  for (const p of Object.keys(was)) if (!(p in now)) steps.push(['remove', was[p].bytes, p, '']);
  return steps;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const [action, ...args] = process.argv.slice(2), components = file => JSON.parse(readFileSync(file, 'utf8')).components;
  if (action === 'plan') {
    const [installed, incoming, dest, ...broken] = args;
    for (const step of planUpgrade(components(installed), components(incoming), dest, broken) ?? []) console.log(step.join('\t'));
  } else if (action === 'same') {
    const [installed, dest, part] = args, recorded = components(installed)?.[part];
    process.exitCode = recorded && componentDigest(join(dest, part)).sha256 === recorded.sha256 ? 0 : 1;
  } else { console.error('Give plan or same.'); process.exitCode = 2; }
}
