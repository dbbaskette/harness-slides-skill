// What makes a macOS zip traceable: the Harness Brand commit it carries, its Python wheels' pins, the rule that one
// version number is never two different zips, and the instructions handed out with it.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** Harness Brand at exactly `commit`, as its installer ships it, in the new folder `into`: from `checkout` (a local
 *  clone; its uncommitted files are never used), else fetched from `url` into the cache. */
export async function stageHarnessBrand({ url, checkout, commit, version, cache, into }) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('HARNESS_BRAND_COMMIT must be a full commit id.');
  const has = dir => { try { git(dir, 'cat-file', '-e', `${commit}^{commit}`); return true; } catch { return false; } };
  let from = checkout;
  if (from) { if (!has(from)) throw new Error(`${from} does not hold the pinned Harness Brand commit ${commit}. Fetch it there, or change the pin in versions.env.`); }
  else {
    from = join(cache, 'harness-brand.git');
    if (!existsSync(from)) { mkdirSync(from, { recursive: true }); git(from, 'init', '--quiet', '--bare'); }
    if (!has(from)) git(from, 'fetch', '--quiet', '--depth', '1', url, commit);
  }
  const whole = `${into}.whole`;
  for (const dir of [whole, into]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }
  git(from, 'archive', '--format=tar', '-o', `${whole}.tar`, commit);
  execFileSync('tar', ['-xf', `${whole}.tar`, '-C', whole]);
  const { SHIPPED, shipped } = await import(pathToFileURL(join(whole, 'scripts', 'lib', 'install.mjs')).href);
  for (const name of SHIPPED) if (existsSync(join(whole, name))) cpSync(join(whole, name), join(into, name), { recursive: true, filter: path => shipped(relative(whole, path)) });
  rmSync(whole, { recursive: true, force: true }); rmSync(`${whole}.tar`, { force: true });
  const found = JSON.parse(readFileSync(join(into, 'package.json'), 'utf8'));
  if (found.name !== 'harness-brand' || found.version !== version) throw new Error(`Commit ${commit} is ${found.name} ${found.version}, not Harness Brand ${version}: HARNESS_BRAND_VERSION and HARNESS_BRAND_COMMIT in versions.env must move together.`);
  return into;
}

const pin = line => /^([A-Za-z0-9._-]+)==([^\s;]+)/.exec(line.trim());
const pins = text => new Map(text.split('\n').map(pin).filter(Boolean).map(([, name, version]) => [name.toLowerCase().replace(/[-_.]+/g, '-'), version]));

/** Stops unless every package Harness Brand asks for is in wheels.txt at the version it asks for. */
export function checkWheelPins(requirements, wheels) {
  const locked = pins(wheels);
  for (const line of requirements.split('\n').map(each => each.trim()).filter(each => each && !each.startsWith('#'))) {
    const [, name, version] = pin(line) ?? [];
    if (!name) throw new Error(`Harness Brand's requirement "${line}" is not pinned exactly.`);
    const held = locked.get(name.toLowerCase().replace(/[-_.]+/g, '-'));
    if (held !== version) throw new Error(`Harness Brand needs ${name} ${version}, and wheels.txt pins ${held ?? 'none'}. Update wheels.txt.`);
  }
}

/** Stops when `zip` exists and was built from something else: one version number is one set of contents. */
export function refuseOverwrite(zip, { commit, brandsCommit }) {
  if (!existsSync(zip)) return;
  let was = null;
  try { was = JSON.parse(execFileSync('unzip', ['-p', zip, `${basename(zip, '.zip')}/payload/bundle.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* not a bundle zip: never replaced */ }
  if (was && was.commit === commit && (was.brands?.commit ?? null) === (brandsCommit ?? null)) return;
  throw new Error(`${zip} already exists and was built from ${was ? `commit ${String(was.commit).slice(0, 12)}${was.commit === commit ? ' with other brands' : ''}` : 'something else'}. It was left as it is: raise the version in package.json, or move that zip away if nobody has it.`);
}

/** Writes the instructions for the people who get the zip; an earlier file of that name is renamed, never replaced. */
export function writeInstructions(template, file, values) {
  const text = template.replace(/@([A-Z0-9_]+)@/g, (_, key) => { if (!(key in values)) throw new Error(`The instructions template names @${key}@, which has no value.`); return values[key]; });
  if (existsSync(file) && readFileSync(file, 'utf8') !== text) renameSync(file, file.replace(/\.txt$/, ` (before ${new Date().toISOString().slice(0, 19).replaceAll(':', '.')}).txt`));
  writeFileSync(file, text);
  return file;
}
