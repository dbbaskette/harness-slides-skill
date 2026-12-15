import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// The macOS bundle's installer points the commands in Harness Brand's skill files at the bundle's own node and python3.
const exec = promisify(execFile), script = fileURLToPath(new URL('../tools/bundle-macos/rewrite-harness-brand.mjs', import.meta.url));
const bundle = '/Users/x/Library/Application Support/Harness Slides Bundle';
const node = `"${bundle}/bin/node"`, python = `"${bundle}/bin/python3"`;

// A Harness Brand release folder with the skill files the rewrite reads. version 1.5.1 wrote the shortcuts' commands as
// plain `python3 scripts/brand.py`; 1.5.2 writes the runtime's own interpreter and adds a sentence about the bundle's node.
async function release(t, version) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'harness-hb-rewrite-'))); t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'versions', `${version}-abc`);
  await mkdir(join(root, 'references'), { recursive: true });
  const newer = version === '1.5.2';
  await writeFile(join(root, 'SKILL.md'), `---\nname: harness-brand\n---\n\n# Harness Brand\n\nRun every command from this skill's folder:\n\n\`\`\`sh\nnode scripts/harness-brand.mjs <command> [options]\n\`\`\`\n\n${newer ? 'If `node` is not on PATH and the Harness Slides bundle is installed, run the same command with\n`"$HOME/Library/Application Support/Harness Slides Bundle/bin/node"` in place of `node`.\n\n' : ''}Recorded with \`node scripts/harness-brand.mjs data --set FOLDER\`.\n`);
  await writeFile(join(root, 'references', 'rebranding.md'), 'Run `node scripts/harness-brand.mjs rebrand status --brand ID`.\n\n```sh\npython3 scripts/brand.py FILE.docx --document solution-brief\n```\n');
  await writeFile(join(root, 'references', 'document-templates.md'), '```sh\npython3 scripts/brand.py \'DOC.docx\' --document white-paper-tech --output both\n```\n\n```sh\npython3 scripts/brand.py FILE.docx --document solution-brief --output word\n```\n');
  await writeFile(join(root, 'references', 'harness-slides.md'), '`node <Harness Brand>/scripts/harness-brand.mjs …`, each naming the brands folder.\n');
  await writeFile(join(root, 'references', 'slide-review.md'), 'node <Harness Brand>/scripts/harness-brand.mjs presentation --brand B --file deck.pptx\n');
  const launch = newer ? `"${join(dir, 'current')}/rebrand/.venv/bin/python3" scripts/brand.py` : 'python3 scripts/brand.py';
  for (const name of ['true-source-brand', 'tanzu-brand']) {
    await mkdir(join(root, 'brand-skills', name), { recursive: true });
    await writeFile(join(root, 'brand-skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n\n# Branding\n\n\`\`\`sh\n${launch} 'SOURCE_URL' --review\n\`\`\`\n\n\`\`\`sh\n${launch} 'DOC.docx' --document white-paper-tech --output both\n\`\`\`\n`);
  }
  return { root, launch };
}
const rewrite = (root, ...extra) => exec(process.execPath, [script, '--bundle', bundle, '--harness-brand', root, '--shortcuts', 'true-source-brand,tanzu-brand', ...extra]);
const read = (root, name) => readFile(join(root, name), 'utf8');

test('Harness Brand 1.5.1 skill files: node and python3 commands name the bundle, with the note under the heading', async t => {
  const { root } = await release(t, '1.5.1');
  await rewrite(root);
  const skill = await read(root, 'SKILL.md');
  assert.match(skill, new RegExp(`^${node.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} scripts/harness-brand\\.mjs <command>`, 'm'));
  assert.doesNotMatch(skill, /(?<![\w/".-])node scripts\/harness-brand\.mjs/);
  assert.match(skill, /# Harness Brand\n\n> \*\*In this install\*\* run `node`, `python3` and `gcloud`/);
  assert.match(await read(root, 'references/rebranding.md'), new RegExp(`${python.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} scripts/brand\\.py`));
  assert.match(await read(root, 'references/slide-review.md'), /^"[^"]+\/bin\/node" <Harness Brand>\/scripts/);
  assert.equal((await read(root, 'references/document-templates.md')).split(`${python} scripts/brand.py`).length, 3);
  const shortcut = await read(root, 'brand-skills/true-source-brand/SKILL.md');
  assert.equal(shortcut.split(`${python} scripts/brand.py`).length, 3);
  // Running it again changes nothing.
  const before = await Promise.all(['SKILL.md', 'references/rebranding.md', 'brand-skills/tanzu-brand/SKILL.md'].map(name => read(root, name)));
  const { stdout } = await rewrite(root);
  assert.match(stdout, /already done/);
  assert.deepEqual(await Promise.all(['SKILL.md', 'references/rebranding.md', 'brand-skills/tanzu-brand/SKILL.md'].map(name => read(root, name))), before);
});

test('Harness Brand 1.5.2 skill files: the shortcut interpreter is kept and the bundle-node sentence is left alone', async t => {
  const { root, launch } = await release(t, '1.5.2');
  await rewrite(root);
  const skill = await read(root, 'SKILL.md');
  assert.match(skill, /If `node` is not on PATH and the Harness Slides bundle is installed, run the same command with\n`"\$HOME\/Library\/Application Support\/Harness Slides Bundle\/bin\/node"` in place of `node`\./);
  assert.doesNotMatch(skill, /(?<![\w/".-])node scripts\/harness-brand\.mjs/);
  assert.equal(skill.split(`${node} scripts/harness-brand.mjs`).length, 3);
  const shortcut = await read(root, 'brand-skills/true-source-brand/SKILL.md');
  assert.equal(shortcut.split(`${launch} `).length, 3);
  assert.ok(!shortcut.includes(`${python} scripts/brand.py`));
  assert.match(shortcut, /# Branding\n\n> \*\*In this install\*\*/);
  // The plain-text reference is still rewritten.
  assert.match(await read(root, 'references/rebranding.md'), /Harness Slides Bundle\/bin\/python3" scripts\/brand\.py/);
  assert.equal((await read(root, 'references/document-templates.md')).split(`${python} scripts/brand.py`).length, 3);
});

test('a Harness Brand whose guides run the worker through harness-brand.mjs needs no python3 command in them', async t => {
  const { root } = await release(t, '1.5.2'), run = 'node scripts/harness-brand.mjs rebrand run SOURCE --brand ID';
  await writeFile(join(root, 'references', 'rebranding.md'), `\`\`\`sh\n${run} --review\n\`\`\`\n`);
  await writeFile(join(root, 'references', 'document-templates.md'), `\`\`\`sh\n${run} --document white-paper-tech\n\`\`\`\n\nFrom a shortcut, use the \`scripts/brand.py\` command in its \`SKILL.md\`.\n`);
  await rewrite(root);
  for (const name of ['rebranding.md', 'document-templates.md']) assert.ok((await read(root, `references/${name}`)).includes(`\n${node} scripts/harness-brand.mjs rebrand run SOURCE`), name);
  assert.match((await rewrite(root)).stdout, /already done/);
});

test('a Harness Brand release that words a command differently stops the install, naming the file, and changes nothing', async t => {
  const { root } = await release(t, '1.5.1');
  await writeFile(join(root, 'references', 'slide-review.md'), 'harness-brand presentation --brand B\n');
  const before = await read(root, 'SKILL.md');
  await assert.rejects(rewrite(root), error => /references\/slide-review\.md: expected/.test(error.stderr));
  assert.equal(await read(root, 'SKILL.md'), before);
  await assert.rejects(exec(process.execPath, [script, '--bundle', bundle, '--harness-brand', root, '--shortcuts', 'missing-brand']), error => /brand-skills\/missing-brand\/SKILL\.md: missing/.test(error.stderr));
});
