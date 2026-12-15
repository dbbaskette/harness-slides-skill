#!/usr/bin/env node
// Runs a staged or unzipped bundle's own install.sh and uninstall.sh in a temporary home, without Google sign-in or
// LibreOffice, and checks what they set up and that they leave nothing behind. build.mjs ends with it, so a zip whose
// installer does not work with the Harness Brand or the tools inside it is never written.
//
//   node tools/bundle-macos/check-install.mjs <unzipped folder>
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkInstall(folder) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-bundle-check-'))), home = join(root, 'home'); mkdirSync(home);
  const bundle = JSON.parse(readFileSync(join(folder, 'payload', 'bundle.json'), 'utf8'));
  const run = (script, ...args) => {
    const done = spawnSync('/bin/bash', [join(folder, script), ...args], { cwd: folder, encoding: 'utf8', input: '', maxBuffer: 64 * 1024 * 1024,
      env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: root, HARNESS_BUNDLE_NO_CLIPBOARD: '1', HARNESS_BUNDLE_APPS_DIR: join(root, 'no-apps') } });
    if (done.status !== 0) throw new Error(`${script} failed (exit ${done.status}):\n${(done.stdout + done.stderr).trim().split('\n').slice(-25).join('\n')}`);
    return done.stdout;
  };
  try {
    run('install.sh', '--skip-login', '--no-libreoffice');
    const brand = JSON.parse(readFileSync(join(home, 'Library', 'Application Support', 'Harness Brand', 'current', 'package.json'), 'utf8')).version;
    if (brand !== bundle.harnessBrand.version) throw new Error(`install.sh set up Harness Brand ${brand}, not the bundle's ${bundle.harnessBrand.version}.`);
    for (const skill of ['.claude/skills/harness-slides', ...['.claude', '.codex'].flatMap(agent => ['harness-brand', ...bundle.brands.shortcuts].map(name => `${agent}/skills/${name}`))]) {
      if (!existsSync(join(home, skill, 'SKILL.md'))) throw new Error(`install.sh left ~/${skill} without its SKILL.md.`);
    }
    run('uninstall.sh');
    const left = [];
    const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name), rel = relative(home, path); if (rel === join('Library', 'Logs')) continue; if (entry.isDirectory()) walk(path); else left.push(rel); } };
    walk(home);
    if (left.length) throw new Error(`uninstall.sh left ${left.length} file(s) or link(s) behind: ${left.slice(0, 8).join(', ')}`);
    return { version: bundle.version, harnessBrand: brand };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  if (!process.argv[2]) { console.error('Usage: node tools/bundle-macos/check-install.mjs <unzipped bundle folder>'); process.exit(2); }
  try { const done = checkInstall(resolve(process.argv[2])); console.log(`Installs and uninstalls cleanly: Harness Slides ${done.version} with Harness Brand ${done.harnessBrand}.`); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
