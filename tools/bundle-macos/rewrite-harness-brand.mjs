#!/usr/bin/env node
// Run by install.sh after Harness Brand's own installer: points the commands that Harness Brand's skill files tell the
// agent to run at the bundle's tools, since a colleague's Mac may have no node and only the python3 stub of the Command
// Line Tools. Changes the installed release behind <Harness Brand>/current only, and stops with an error naming the file
// when an expected command is missing, so a Harness Brand release that words them differently is caught at install.
//
// With --backup DIR, each file's text before the change is kept in DIR (and DIR/files.txt lists the release folder and
// the files), so --uninstall can put a Harness Brand that was installed before the bundle back as it was.
//
//   node rewrite-harness-brand.mjs --bundle DIR --harness-brand <shared>/current --shortcuts a-brand,b-brand [--backup DIR]
import { readFileSync, writeFileSync, realpathSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { bundle: { type: 'string' }, 'harness-brand': { type: 'string' }, shortcuts: { type: 'string', default: '' }, backup: { type: 'string' } } });
if (!values.bundle || !values['harness-brand']) { console.error('Give --bundle DIR and --harness-brand DIR.'); process.exit(2); }
const bundle = values.bundle, root = realpathSync(values['harness-brand']);
const node = `"${bundle}/bin/node"`, python = `"${bundle}/bin/python3"`, gcloud = `"${bundle}/bin/gcloud"`;
const note = `> **In this install** run \`node\`, \`python3\` and \`gcloud\` as ${node}, ${python} and ${gcloud}, including in the commands \`guidance\` and other Harness Brand commands print.`;

// [file, [[pattern, replacement, already-rewritten text]...], insert the note?]
const nodeHere = [/(?<![\w/".-])node scripts\/harness-brand\.mjs/g, `${node} scripts/harness-brand.mjs`, `${node} scripts/harness-brand.mjs`];
const nodeNamed = [/(?<![\w/".-])node <Harness Brand>\/scripts\/harness-brand\.mjs/g, `${node} <Harness Brand>/scripts/harness-brand.mjs`, `${node} <Harness Brand>/scripts/harness-brand.mjs`];
// Harness Brand 1.5.2 and later already write the shortcut's commands with the rebranding runtime's own interpreter,
// "<Harness Brand>/rebrand/.venv/bin/python3" scripts/brand.py, which runs without python3 on PATH: that counts as done.
const pythonShortcut = [/(?<![\w/".-])python3 scripts\/brand\.py/g, `${python} scripts/brand.py`, `${python} scripts/brand.py`, /"[^"\n]*\/rebrand\/\.venv\/bin\/python3" scripts\/brand\.py/];
const shortcuts = values.shortcuts.split(',').map(name => name.trim()).filter(Boolean);
const files = [
  ['SKILL.md', [nodeHere], true],
  ['references/rebranding.md', [nodeHere, pythonShortcut], false],
  ['references/document-templates.md', [pythonShortcut], false],
  ['references/harness-slides.md', [nodeNamed], false],
  ['references/slide-review.md', [nodeNamed], false],
  ...shortcuts.map(name => [`brand-skills/${name}/SKILL.md`, [pythonShortcut], true]),
];

const problems = [], changed = [], originals = new Map();
for (const [name, rules, withNote] of files) {
  const path = join(root, name);
  if (!existsSync(path)) { problems.push(`${name}: missing`); continue; }
  let text = readFileSync(path, 'utf8');
  const before = text;
  for (const [pattern, replacement, done, alsoDone] of rules) {
    const found = text.match(pattern)?.length ?? 0;
    if (!found && !text.includes(done) && !(alsoDone && alsoDone.test(text))) { problems.push(`${name}: expected "${pattern.source.replace(/^\(\?<!\[[^\]]*\]\)/, '').replaceAll('\\', '')}"`); continue; }
    text = text.replace(pattern, replacement);
  }
  if (withNote && !text.includes(note)) {
    // After the first top-level heading.
    const heading = /^# .*$/m.exec(text);
    if (!heading) { problems.push(`${name}: no "# " heading to put the note under`); continue; }
    const at = heading.index + heading[0].length;
    text = `${text.slice(0, at)}\n\n${note}${text.slice(at)}`;
  }
  if (text !== before) { originals.set(name, before); changed.push({ name, path, text }); }
}
if (problems.length) {
  console.error(`Harness Brand's skill files are not as this bundle expects (${root}):\n  ${problems.join('\n  ')}\nThe bundled tools are not named in them; rebuild the bundle for this Harness Brand release.`);
  process.exit(1);
}
// Only once every file is known to match: originals first, then the changes.
if (values.backup) {
  for (const [name, text] of originals) { mkdirSync(dirname(join(values.backup, name)), { recursive: true }); writeFileSync(join(values.backup, name), text); }
  writeFileSync(join(values.backup, 'files.txt'), [root, ...originals.keys()].join('\n') + '\n');
}
for (const { path, text } of changed) writeFileSync(path, text);
console.log(`Pointed Harness Brand's commands at the bundled tools in ${changed.length ? changed.map(c => c.name).join(', ') : 'no file (already done)'}.`);
