// The gcloud access token is kept in this process's memory only, refetched after its time or once when Google answers 401.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedToken, request } from '../scripts/google-drive-deck.mjs';

const tick = ms => new Promise(r => setTimeout(r, ms));

test('the token cache fetches once, shares a fetch in flight, expires, refreshes on request and forgets a failure', async () => {
  let now = 0, fetches = 0, fail = false;
  const provider = cachedToken(async () => { fetches++; await tick(1); if (fail) throw new Error('gcloud failed'); return `token-${fetches}`; }, { lifetimeMs: 1000, now: () => now });
  assert.equal(provider.refreshable, true);
  assert.deepEqual(await Promise.all([provider(), provider()]), ['token-1', 'token-1']);
  assert.equal(fetches, 1);
  now = 999; assert.equal(await provider(), 'token-1');
  now = 1000; assert.equal(await provider(), 'token-2');
  assert.equal(await provider({ refresh: true }), 'token-3');
  assert.equal(await provider(), 'token-3');
  fail = true; await assert.rejects(provider({ refresh: true }), /gcloud failed/);
  fail = false; assert.equal(await provider(), 'token-5');
  assert.equal(fetches, 5);
});

const reply = status => ({ ok: status < 400, status, json: async () => ({}) });
test('a 401 asks a refreshable token provider for a new token and sends the request once more', async () => {
  let fetches = 0;
  const tokenProvider = cachedToken(async () => `token-${++fetches}`);
  const sent = [];
  const fetcher = async (url, options) => { sent.push([options.method ?? 'GET', options.headers.Authorization, options.body]); return reply(sent.length === 1 ? 401 : 200); };
  const body = Buffer.from('upload');
  const response = await request('https://www.googleapis.com/upload/drive/v3/files', { method: 'POST', body }, { tokenProvider, fetcher });
  assert.equal(response.status, 200);
  assert.deepEqual(sent, [['POST', 'Bearer token-1', body], ['POST', 'Bearer token-2', body]]);
  // Only once: a second 401 is the failure it always was.
  sent.length = 0;
  await assert.rejects(request('https://www.googleapis.com/drive/v3/about', {}, { tokenProvider, fetcher: async (url, options) => { sent.push(options.headers.Authorization); return reply(401); } }), /HTTP 401/);
  assert.deepEqual(sent, ['Bearer token-2', 'Bearer token-3']);
});

test('a 401 is not retried for a fixed token provider or a body that cannot be sent twice', async () => {
  let sends = 0;
  const fetcher = async () => { sends++; return reply(401); };
  await assert.rejects(request('https://www.googleapis.com/drive/v3/about', {}, { tokenProvider: async () => 'pinned', fetcher }), /HTTP 401/);
  assert.equal(sends, 1);
  const stream = new ReadableStream({ start(controller) { controller.close(); } });
  await assert.rejects(request('https://www.googleapis.com/drive/v3/files', { method: 'POST', body: stream }, { tokenProvider: cachedToken(async () => 'token'), fetcher }), /HTTP 401/);
  assert.equal(sends, 2);
});

test('requests refused together refetch the token once, and each request is retried only once', async () => {
  let fetches = 0;
  const tokenProvider = cachedToken(async () => { fetches++; await tick(5); return `token-${fetches}`; });
  const sent = [];
  const fetcher = async (url, options) => { sent.push(options.headers.Authorization); await tick(1); return reply(options.headers.Authorization === 'Bearer token-1' ? 401 : 200); };
  const responses = await Promise.all(Array.from({ length: 5 }, () => request('https://www.googleapis.com/drive/v3/about', {}, { tokenProvider, fetcher })));
  assert.deepEqual(responses.map(r => r.status), [200, 200, 200, 200, 200]);
  assert.equal(fetches, 2);
  assert.deepEqual(sent.sort(), [...Array(5).fill('Bearer token-1'), ...Array(5).fill('Bearer token-2')]);
  // A refusal of the token now held, after that refetch finished, refetches again, still once per request.
  sent.length = 0;
  await assert.rejects(request('https://www.googleapis.com/drive/v3/about', {}, { tokenProvider, fetcher: async (url, options) => { sent.push(options.headers.Authorization); return reply(401); } }), /HTTP 401/);
  assert.deepEqual(sent, ['Bearer token-2', 'Bearer token-3']);
  assert.equal(fetches, 3);
});
