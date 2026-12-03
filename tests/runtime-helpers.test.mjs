// Shared runtime helpers: bounded parallel work that reads as a sequential loop, version probes asked once per process,
// and the Python helper runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLimit, probe, python } from '../scripts/lib/common.mjs';

const tick = ms => new Promise(r => setTimeout(r, ms));

test('mapLimit keeps item order, runs at most limit at a time and throws the earliest failure', async () => {
  let running = 0, peak = 0;
  const results = await mapLimit([30, 5, 20, 1, 10, 2], 3, async (ms, i) => { running++; peak = Math.max(peak, running); await tick(ms); running--; return i * 10; });
  assert.deepEqual(results, [0, 10, 20, 30, 40, 50]);
  assert.equal(peak, 3);
  // Item 1 fails after item 3 does: the error thrown is item 1's, as a one-by-one loop would have thrown.
  const started = [];
  await assert.rejects(mapLimit([0, 1, 2, 3, 4, 5, 6, 7], 4, async i => { started.push(i); await tick(i === 1 ? 20 : 1); if (i === 1 || i === 3) throw new Error(`item ${i}`); return i; }), /item 1/);
  // Once a failure is seen no new item starts.
  assert.ok(!started.includes(7));
  assert.deepEqual(await mapLimit([], 4, async () => { throw new Error('never'); }), []);
});

test('probe asks each tool once per runner and asks again after a failure', async () => {
  let calls = 0, fail = true;
  const run = async (command, args) => { calls++; if (command === 'missing' && fail) throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); return { stdout: `${command} ${args.join(' ')} v1` }; };
  const [a, b] = await Promise.all([probe(run, 'pdftoppm', ['-v'], {}), probe(run, 'pdftoppm', ['-v'], {})]);
  assert.equal(a.stdout, 'pdftoppm -v v1'); assert.equal(b, a); assert.equal(calls, 1);
  await probe(run, 'pdfinfo', ['-v'], {}); assert.equal(calls, 2);
  // Another runner is another process's view: it asks for itself.
  await probe(async () => ({ stdout: 'other' }), 'pdftoppm', ['-v'], {}); assert.equal(calls, 2);
  await assert.rejects(probe(run, 'missing', ['-v'], {}), { code: 'ENOENT' });
  fail = false;
  assert.equal((await probe(run, 'missing', ['-v'], {})).stdout, 'missing -v v1');
  assert.equal(calls, 4);
});

test('python runs a helper beside the library with -B and reports its stderr or a missing Python', async () => {
  const seen = [];
  const { stdout } = await python('./pptx-edit.py', ['inspect', 'deck.pptx'], { timeout: 5 }, async (command, args, options) => { seen.push([command, args, options]); return { stdout: 'ok' }; });
  assert.equal(stdout, 'ok');
  assert.equal(seen[0][0], 'python3'); assert.equal(seen[0][1][0], '-B'); assert.match(seen[0][1][1], /scripts[\\/]lib[\\/]pptx-edit\.py$/); assert.deepEqual(seen[0][1].slice(2), ['inspect', 'deck.pptx']); assert.deepEqual(seen[0][2], { timeout: 5 });
  await assert.rejects(python('./x.py', [], {}, async () => { throw Object.assign(new Error('spawn python3 ENOENT'), { code: 'ENOENT' }); }), { message: 'Python 3.9+ is required. Run harness-slides doctor.' });
  await assert.rejects(python('./x.py', [], {}, async () => { throw Object.assign(new Error('Command failed'), { code: 1, stderr: '  Not a PPTX\n' }); }), { message: 'Not a PPTX' });
});

test('mapLimit treats a missing, fractional or non-positive limit as at least one worker', async () => {
  for (const limit of [NaN, undefined, 'x', 0, -3, 0.5, 2.7, Infinity]) {
    let running = 0, peak = 0;
    const results = await mapLimit([1, 2, 3], limit, async n => { running++; peak = Math.max(peak, running); await tick(1); running--; return n * 2; });
    assert.deepEqual(results, [2, 4, 6], String(limit));
    assert.ok(peak >= 1 && peak <= (limit === 2.7 ? 2 : 3), String(limit));
  }
});
