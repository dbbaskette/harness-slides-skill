#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFile, realpath, writeFile, mkdir, rename, lstat } from 'node:fs/promises';
import { basename, resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { exec } from './lib/common.mjs';

const pptxType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const slidesType = 'application/vnd.google-apps.presentation';
const idPattern = /^[A-Za-z0-9_-]+$/;

export async function printAccessToken(run = exec) {
  const { stdout } = await run('gcloud', ['auth', 'print-access-token'], { timeout: 30_000 }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('The Google Cloud CLI (gcloud) was not found, and Google Drive needs it. Install it and run gcloud auth login --enable-gdrive-access --force, or render on this computer with --renderer local.');
  });
  const token = stdout.trim();
  if (!token) throw new Error('gcloud returned no access token. Run gcloud auth login --enable-gdrive-access --force.');
  return token;
}

// A token provider that asks fetchToken once and gives the same token for lifetimeMs, in this process's memory only.
// Calls made while the token is being fetched share that fetch; a failed fetch is not kept. Called with {refresh:true}
// it fetches again, unless a fetch is already under way, or (given stale, the token that was refused) the token held is
// already a newer one: many requests refused together cause one refetch. It is marked refreshable, so request() can ask
// it again once when Google answers 401.
export function cachedToken(fetchToken, { lifetimeMs = 45 * 60_000, now = Date.now } = {}) {
  let held = null;
  const provider = async ({ refresh = false, stale } = {}) => {
    const renewed = held && (held.pending || stale !== undefined && held.value !== stale);
    if (refresh ? !renewed : !held || now() - held.at >= lifetimeMs) {
      const pending = fetchToken(), entry = { token: pending, at: now(), pending: true };
      held = entry;
      pending.then(value => { entry.pending = false; entry.value = value; }, () => { entry.pending = false; if (held === entry) held = null; });
    }
    return held.token;
  };
  provider.refreshable = true;
  return provider;
}

// gcloud's access token, asked once per process and again after 45 minutes or when Google refuses it. A process that
// outlives gcloud auth login or an account switch keeps the old token until then; a CLI run is one-shot, and a 401
// from a token that was signed out forces the refresh.
export const gcloudToken = cachedToken(() => printAccessToken());

const replayable = body => body === undefined || body === null || typeof body === 'string' || body instanceof Uint8Array;
export async function request(url, options, { tokenProvider = gcloudToken, fetcher = fetch } = {}) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || !['www.googleapis.com','slides.googleapis.com'].includes(endpoint.hostname)) throw new Error('OAuth requests must target a known Google API host');
  let sentWith;
  const send = async refresh => {
    const token = sentWith = await tokenProvider(...(refresh ? [{ refresh, stale: sentWith }] : []));
    if (!token) throw new Error('No gcloud access token is available. Run gcloud auth login --enable-gdrive-access --force.');
    return fetcher(url, {
      ...options,
      headers: { ...options?.headers, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(120_000),
    });
  };
  let response = await send(false);
  // A cached token can expire before its time is up (gcloud may hand out one close to its end): fetch a new one and send once more.
  if (response.status === 401 && tokenProvider.refreshable && replayable(options?.body)) response = await send(true);
  if (!response.ok) {
    let error;
    try { error = (await response.json()).error; } catch { /* Non-JSON failures use the generic diagnostic. */ }
    const reasons = new Set([...(error?.errors ?? []).map(x=>x.reason), ...(error?.details ?? []).map(x=>x.reason)]);
    // Classify known reasons without echoing arbitrary provider text or private URLs.
    const guidance = reasons.has('exportSizeLimitExceeded')
      ? 'File exceeds the Drive export size limit. Ask the user to download the deck as PowerPoint and supply the .pptx; do not try another route.'
      : reasons.has('SERVICE_DISABLED') || reasons.has('API_DISABLED') || reasons.has('CONSUMER_INVALID')
        ? 'The API is unavailable to this OAuth client or quota project. Use the Drive/PPTX path: drive export, edit the PPTX, drive import. Repeating login will not enable the API.'
        : 'Check account, Drive scopes, file access, and organization policy.';
    throw new Error(`Google API request failed (HTTP ${response.status}). ${guidance}`);
  }
  return response;
}

function validId(id, label) {
  if (!idPattern.test(id ?? '')) throw new Error(`${label} must be a Google Drive ID.`);
  return id;
}

function isZip(bytes) {
  return bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

export async function checkDriveAccess(deps = {}) {
  const url = new URL('https://www.googleapis.com/drive/v3/about');
  url.searchParams.set('fields', 'user(emailAddress,displayName),importFormats');
  const response = await request(url, {}, deps);
  const about = await response.json();
  if (!about.user?.emailAddress) throw new Error('Drive did not return an account. Access is unverified.');
  return {
    account: about.user.emailAddress,
    pptxImportAdvertised: about.importFormats?.[pptxType]?.includes(slidesType) ?? false,
  };
}

// Read-only probes; an advertised permission is not a successful edit test.
export async function probeGooglePresentation(fileId, deps = {}) {
  validId(fileId, 'Presentation ID');
  const checks = [];
  const probe = async (name, url, inspect) => {
    try {
      const data = await (await request(url, {}, deps)).json();
      checks.push({ name, status: 'available', detail: inspect(data) });
      return data;
    } catch {
      checks.push({ name, status: 'unverified', next: 'Use the Drive/PPTX path: drive check, then drive export and drive import.' });
      return null;
    }
  };
  await probe('google-file', `https://www.googleapis.com/drive/v3/files/${fileId}?supportsAllDrives=true&fields=id,mimeType,capabilities(canEdit)`, data => {
    if (data.mimeType !== slidesType) throw new Error('Not native Slides');
    return data.capabilities?.canEdit ? 'Native Slides; edit permission advertised, editing untested.' : 'Native Slides; edit permission unconfirmed.';
  });
  const deck = await probe('google-objects', `https://slides.googleapis.com/v1/presentations/${fileId}?fields=presentationId,slides(objectId)`, data => {
    if (!Array.isArray(data.slides)) throw new Error('No inventory');
    return `${data.slides.length} native slides read.`;
  });
  const page = deck?.slides[0]?.objectId;
  if (page && /^[A-Za-z0-9_-]+$/.test(page)) {
    await probe('google-preview', `https://slides.googleapis.com/v1/presentations/${fileId}/pages/${page}/thumbnail`, data => {
      if (!data.contentUrl) throw new Error('No preview');
      return 'Preview endpoint responded. The agent must open the image to verify visibility.';
    });
  } else checks.push({ name: 'google-preview', status: 'unverified', next: 'Preview through the Drive preview pool: review --file deck.pptx --renderer google.' });
  return checks;
}

export async function exportDeck({ fileId, output }, deps = {}) {
  validId(fileId, 'Presentation ID');
  if (!output?.toLowerCase().endsWith('.pptx')) throw new Error('Output must be a .pptx path.');
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${fileId}/export`);
  url.searchParams.set('mimeType', pptxType);
  const response = await request(url, {}, deps);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!isZip(bytes)) throw new Error('Drive did not return a PPTX ZIP; no output was saved.');
  await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
  return { output: resolve(output), bytes: bytes.length };
}

export function multipartPptx(bytes, metadata, boundary = `harness-${randomUUID()}`) {
  const before = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: ${pptxType}\r\n\r\n`,
  );
  const after = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([before, bytes, after]), contentType: `multipart/related; boundary=${boundary}` };
}

export async function importDeck({ file, name, folderId, preview = false }, deps = {}) {
  if (!file?.toLowerCase().endsWith('.pptx')) throw new Error('Input must be a .pptx path.');
  if (folderId) validId(folderId, 'Folder ID');
  const bytes = await readFile(file);
  if (!isZip(bytes)) throw new Error('Input is not a PPTX ZIP.');
  const title = name ?? basename(file).replace(/\.pptx$/i, '');
  if (!title.trim()) throw new Error('Presentation name must not be empty.');
  const owner=preview?randomUUID():null;
  const metadata = { name: title, mimeType: slidesType, ...(owner?{appProperties:{harnessPreviewOwner:owner}}:{}), ...(folderId ? { parents: [folderId] } : {}) };
  const { body, contentType } = multipartPptx(bytes, metadata);
  const url = new URL('https://www.googleapis.com/upload/drive/v3/files');
  url.searchParams.set('uploadType', 'multipart');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('fields', 'id,name,mimeType,webViewLink,version');
  let response;
  try {
    response = await request(url, { method: 'POST', headers: { 'Content-Type': contentType }, body }, deps);
  } catch (error) {
    throw new Error(`${error.message} Inspect Drive before retrying; an uncertain upload can create a duplicate.`, { cause: error });
  }
  let created;
  try { created = await response.json(); }
  catch { throw new Error('Drive returned an unreadable upload response. Inspect Drive before retrying.'); }
  if (!created.id || created.mimeType !== slidesType) throw new Error('Upload response did not confirm a native Google Slides file. Inspect Drive before retrying.');
  if(preview)await savePreview({fileId:created.id,owner,version:created.version??null},deps).catch(error=>{throw new Error(`Preview created (${created.id}), but its ownership receipt could not be saved. Preserve that file; omit --file-id to create a new preview. ${error.message}`);});
  return { id: created.id, name: created.name ?? title, url: created.webViewLink ?? `https://docs.google.com/presentation/d/${created.id}/edit` };
}

export const previewPrefix = 'Preview: ';

function previewState(deps){return deps.previewState??process.env.HARNESS_PREVIEW_STATE??join(homedir(),'.local','share','harness-slides','previews');}
async function savePreview(receipt,deps){
  validId(receipt.fileId,'Preview ID');const dir=resolve(previewState(deps));await mkdir(dir,{recursive:true,mode:0o700});
  const stat=await lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw new Error('Preview receipt directory must be private');
  const temporary=join(dir,`${receipt.fileId}.${randomUUID()}.tmp`);await writeFile(temporary,JSON.stringify(receipt),{flag:'wx',mode:0o600});await rename(temporary,join(dir,`${receipt.fileId}.json`));
}

// Validate the previous preview, then preserve it and create a fresh native deck.
export async function updateDeck({ fileId, file }, deps = {}) {
  validId(fileId, 'Presentation ID');
  if (!file?.toLowerCase().endsWith('.pptx')) throw new Error('Input must be a .pptx path.');
  const bytes = await readFile(file);
  if (!isZip(bytes)) throw new Error('Input is not a PPTX ZIP.');
  let receipt;try{receipt=JSON.parse(await readFile(join(previewState(deps),`${fileId}.json`),'utf8'));}catch{throw new Error('No preview ownership receipt. Omit --file-id to create a new preview; existing files are preserved.');}
  const current = await (await request(`https://www.googleapis.com/drive/v3/files/${fileId}?supportsAllDrives=true&fields=id,name,mimeType,appProperties,version`, {}, deps)).json();
  if (current.mimeType !== slidesType || !String(current.name ?? '').startsWith(previewPrefix)) throw new Error(`Refusing to overwrite a Drive file that is not a "${previewPrefix}…" Google Slides deck. Omit --file-id to create a new preview file.`);
  if(!receipt.owner||current.appProperties?.harnessPreviewOwner!==receipt.owner)throw new Error('Preview ownership differs; omit --file-id to create a new preview.');
  if(!receipt.version||String(current.version)!==String(receipt.version))throw new Error('Preview changed remotely or its version is unverified; preserve it and omit --file-id to create a new preview.');
  // Drive media replacement has no established atomic version guard here. Even
  // after checking the receipt, preserve the old deck: a collaborator could edit
  // it between this read and a write. Return the new ID for subsequent renders.
  return {...await importDeck({file,name:current.name,preview:true},deps),previousFileId:fileId,preservedPrevious:true};
}

// Google's own render of a native deck, as PDF.
export async function exportPdf({ fileId, output }, deps = {}) {
  validId(fileId, 'Presentation ID');
  if (!output?.toLowerCase().endsWith('.pdf')) throw new Error('Output must be a .pdf path.');
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${fileId}/export`);
  url.searchParams.set('mimeType', 'application/pdf');
  // An export is a read: after a Drive server error it is asked for again, a few times.
  let bytes;
  for (let attempt = 1; ; attempt++) {
    try { bytes = Buffer.from(await (await request(url, {}, deps)).arrayBuffer()); break; }
    catch (error) { if (attempt >= (deps.attempts ?? 3) || !/HTTP 5\d\d/.test(error.message)) throw error; await new Promise(r => setTimeout(r, (deps.retryMs ?? 1500) * attempt)); }
  }
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Drive did not return a PDF; no output was saved.');
  await writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
  return { output: resolve(output), bytes: bytes.length };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { 'file-id': { type: 'string' }, output: { type: 'string' }, file: { type: 'string' }, name: { type: 'string' }, 'folder-id': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true,
  });
  const [action, ...extra] = positionals;
  if (values.help || !action) {
    console.log('Usage: harness-slides drive check | export --file-id ID --output deck.pptx | import --file deck.pptx [--name TITLE] [--folder-id ID]');
    return;
  }
  if (extra.length) throw new Error('Expected one Drive action.');
  const allowed = action === 'check' ? [] : action === 'export' ? ['file-id', 'output'] : action === 'import' ? ['file', 'name', 'folder-id'] : null;
  if (!allowed) throw new Error('Drive action must be check, export, or import.');
  for (const key of Object.keys(values)) if (key !== 'help' && !allowed.includes(key)) throw new Error(`--${key} is not valid for drive ${action}.`);
  let result;
  if (action === 'check') result = await checkDriveAccess();
  else if (action === 'export') result = await exportDeck({ fileId: values['file-id'], output: values.output });
  else result = await importDeck({ file: values.file, name: values.name, folderId: values['folder-id'] });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(resolve(process.argv[1]))).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
