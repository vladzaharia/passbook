import type { z } from 'zod';
import type { ConnectionFileColumnSchema } from '../../../shared/contracts/connection-files.ts';
import { decryptSecret, type Envelope, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { digestOf, type Entry, PAGE_SIZE } from './files-parse.ts';

/** What a draft shows the admin, kept beside the source so a read never parses the file again. */
export interface FileSummary {
  columns: z.infer<typeof ConnectionFileColumnSchema>[];
  preview: { header: string[]; rows: string[][] };
  sheets: string[];
  idCandidates: string[];
}

export interface StoredRef {
  ref: string;
  digest: string;
  page: number;
}

const ROOT = 'uploads/connection-files/';
const DELETE_BATCH = 1000;
const prefixOf = (orgId: string, fileId: string) => `${ROOT}${orgId}/${fileId}/`;
const rowsOf = (orgId: string, fileId: string, bindId: string) =>
  `${prefixOf(orgId, fileId)}rows/${bindId}/`;
const pageKey = (orgId: string, fileId: string, bindId: string, n: number) =>
  `${rowsOf(orgId, fileId, bindId)}${n}.json`;

const MAGIC = new Uint8Array([0x50, 0x42, 0x45, 0x31]); // PBE1
const HEAD = MAGIC.length + 4 + 12 + 2;
const aadOf = (orgId: string, fileId: string, part: string) =>
  `connection-file:${orgId}:${fileId}:${part}`;

function pack(e: Envelope): Uint8Array {
  const out = new Uint8Array(HEAD + e.wrappedDek.length + e.ciphertext.length);
  const view = new DataView(out.buffer);
  out.set(MAGIC);
  view.setUint32(MAGIC.length, e.kekVersion);
  out.set(e.iv, MAGIC.length + 4);
  view.setUint16(MAGIC.length + 16, e.wrappedDek.length);
  out.set(e.wrappedDek, HEAD);
  out.set(e.ciphertext, HEAD + e.wrappedDek.length);
  return out;
}

function unpack(bytes: Uint8Array): Envelope {
  if (bytes.length < HEAD || MAGIC.some((b, i) => bytes[i] !== b))
    throw new Error('connection file object is not sealed');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wrapLen = view.getUint16(MAGIC.length + 16);
  return {
    kekVersion: view.getUint32(MAGIC.length),
    iv: bytes.slice(MAGIC.length + 4, MAGIC.length + 16),
    wrappedDek: bytes.slice(HEAD, HEAD + wrapLen),
    ciphertext: bytes.slice(HEAD + wrapLen),
  };
}

/** Parts are sealed with the envelope scheme, bound to org, file and part so objects cannot be swapped. */
async function put(
  ctx: ServiceContext,
  key: string,
  orgId: string,
  fileId: string,
  part: string,
  data: Uint8Array | string,
): Promise<void> {
  const ring = await loadKekRing(ctx.env);
  await ctx.env.BUCKET.put(key, pack(await encryptSecret(ring, data, aadOf(orgId, fileId, part))));
}

async function open(
  ctx: ServiceContext,
  key: string,
  orgId: string,
  fileId: string,
  part: string,
): Promise<Uint8Array | null> {
  const object = await ctx.env.BUCKET.get(key);
  if (!object) return null;
  const ring = await loadKekRing(ctx.env);
  return decryptSecret(
    ring,
    unpack(new Uint8Array(await object.arrayBuffer())),
    aadOf(orgId, fileId, part),
  );
}

async function openJson<T>(
  ctx: ServiceContext,
  key: string,
  orgId: string,
  fileId: string,
  part: string,
): Promise<T | null> {
  const bytes = await open(ctx, key, orgId, fileId, part);
  return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as T) : null;
}

export async function putSource(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  bytes: Uint8Array,
): Promise<void> {
  await put(ctx, `${prefixOf(orgId, fileId)}source`, orgId, fileId, 'source', bytes);
}

export async function putSummary(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  summary: FileSummary,
): Promise<void> {
  await put(
    ctx,
    `${prefixOf(orgId, fileId)}summary.json`,
    orgId,
    fileId,
    'summary',
    JSON.stringify(summary),
  );
}

export async function readSource(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
): Promise<Uint8Array | null> {
  return open(ctx, `${prefixOf(orgId, fileId)}source`, orgId, fileId, 'source');
}

export async function readSummary(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
): Promise<FileSummary | null> {
  return openJson<FileSummary>(
    ctx,
    `${prefixOf(orgId, fileId)}summary.json`,
    orgId,
    fileId,
    'summary',
  );
}

/** Writes the row pages and the sorted ref list; returns both so the caller can diff without reading back. */
export async function writeRows(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  bindId: string,
  entries: readonly Entry[],
): Promise<{ pages: number; refs: StoredRef[] }> {
  const refs: StoredRef[] = [];
  let pages = 0;
  for (let at = 0; at < entries.length; at += PAGE_SIZE) {
    const chunk = entries.slice(at, at + PAGE_SIZE);
    await put(
      ctx,
      pageKey(orgId, fileId, bindId, pages),
      orgId,
      fileId,
      `page:${bindId}:${pages}`,
      JSON.stringify(chunk),
    );
    for (const e of chunk) refs.push({ ref: e.ref, digest: await digestOf(e.record), page: pages });
    pages++;
  }
  refs.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  await put(
    ctx,
    `${rowsOf(orgId, fileId, bindId)}refs.json`,
    orgId,
    fileId,
    `refs:${bindId}`,
    JSON.stringify(refs),
  );
  return { pages, refs };
}

export async function readPage(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  bindId: string,
  n: number,
): Promise<Entry[] | null> {
  return openJson<Entry[]>(
    ctx,
    pageKey(orgId, fileId, bindId, n),
    orgId,
    fileId,
    `page:${bindId}:${n}`,
  );
}

export async function readRefs(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  bindId: string,
): Promise<StoredRef[] | null> {
  return openJson<StoredRef[]>(
    ctx,
    `${rowsOf(orgId, fileId, bindId)}refs.json`,
    orgId,
    fileId,
    `refs:${bindId}`,
  );
}

async function deleteUnder(ctx: ServiceContext, prefix: string): Promise<number> {
  let removed = 0;
  let cursor: string | undefined;
  do {
    const listed = await ctx.env.BUCKET.list({
      prefix,
      limit: DELETE_BATCH,
      ...(cursor ? { cursor } : {}),
    });
    const keys = listed.objects.map((o) => o.key);
    if (keys.length > 0) await ctx.env.BUCKET.delete(keys);
    removed += keys.length;
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return removed;
}

/** Every object of one file: source, summary, pages and refs. Lists the prefix, so stray objects go too. */
export const deleteFileObjects = (ctx: ServiceContext, orgId: string, fileId: string) =>
  deleteUnder(ctx, prefixOf(orgId, fileId));

/** One page of the files bucket: each file id seen, with its newest object's upload time. */
export async function listFileIds(
  ctx: ServiceContext,
  cursor: string | undefined,
  limit: number,
): Promise<{
  files: { orgId: string; fileId: string; newest: number }[];
  cursor: string | undefined;
}> {
  const listed = await ctx.env.BUCKET.list({ prefix: ROOT, limit, ...(cursor ? { cursor } : {}) });
  const seen = new Map<string, { orgId: string; fileId: string; newest: number }>();
  for (const o of listed.objects) {
    const [orgId, fileId] = o.key.slice(ROOT.length).split('/');
    if (!orgId || !fileId) continue;
    const key = `${orgId}/${fileId}`;
    const newest = Math.max(seen.get(key)?.newest ?? 0, o.uploaded.getTime());
    seen.set(key, { orgId, fileId, newest });
  }
  return { files: [...seen.values()], cursor: listed.truncated ? listed.cursor : undefined };
}
