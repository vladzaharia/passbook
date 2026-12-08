import type { ScreenArt, ScreenArtKind } from '../../../shared/contracts/screen-art.ts';
import { crc32 } from '../templates/package/hash.ts';
import type {
  NewScreenArtRow,
  ScreenArtImages,
  ScreenArtStore,
  ScreenArtUploadHooks,
  ScreenArtUploadRecord,
} from './ports.ts';

/** In-memory `ScreenArtStore`: what SA1's repo and R2 adapter must do, for tests. */
export class FakeScreenArtStore implements ScreenArtStore {
  rows: (NewScreenArtRow & { status: 'active' | 'quarantined' })[] = [];
  objects = new Map<string, Uint8Array>();
  /** `orgId:sha` pairs blocked in that org. */
  blocked = new Set<string>();
  marked: string[] = [];
  /** Audit records written with their rows; a failing audit stores nothing, as the one batch would. */
  audit: ScreenArtUploadRecord[] = [];
  auditFails: Error | null = null;
  insertFails: Error | null = null;
  loseInsert = false;
  /** Rows to add just before the insert, as a concurrent upload would. */
  raceRow: ((store: FakeScreenArtStore) => void) | null = null;

  artKey(orgId: string, id: string) {
    return `orgs/${orgId}/screen-art/${id}.webp`;
  }

  async countActive(orgId: string, kind: ScreenArtKind) {
    return this.rows.filter((r) => r.orgId === orgId && r.kind === kind && r.status === 'active')
      .length;
  }
  async findBySha(orgId: string, kind: ScreenArtKind, shas: readonly string[]) {
    const row = this.rows.find(
      (r) =>
        r.orgId === orgId && r.kind === kind && (shas.includes(r.sha) || shas.includes(r.inputSha)),
    );
    return row ? artOf(row) : null;
  }
  async isBlocked(orgId: string, shas: readonly string[]) {
    return shas.some((sha) => this.blocked.has(`${orgId}:${sha}`));
  }
  async markReconcile(orgId: string) {
    this.marked.push(orgId);
  }
  async putObject(key: string, bytes: Uint8Array) {
    this.objects.set(key, bytes);
  }
  async deleteObject(key: string) {
    this.objects.delete(key);
  }
  async insertCapped(row: NewScreenArtRow, cap: number, audit: ScreenArtUploadRecord) {
    if (this.insertFails) throw this.insertFails;
    this.raceRow?.(this);
    if (this.rows.some((r) => r.orgId === row.orgId && r.kind === row.kind && r.sha === row.sha))
      return { status: 'exists' as const };
    const count = await this.countActive(row.orgId, row.kind);
    if (this.loseInsert || count >= cap) return { status: 'lost' as const };
    if (this.auditFails) throw this.auditFails;
    const stored = { ...row, status: 'active' as const };
    this.audit.push(audit);
    this.rows.push(stored);
    return { status: 'inserted' as const, art: artOf(stored) };
  }
  async activeBySha(orgId: string, shas: readonly string[]) {
    return this.rows
      .filter((r) => r.orgId === orgId && r.status === 'active' && shas.includes(r.sha))
      .map((r) => ({ sha: r.sha, kind: r.kind }));
  }
  seed(
    orgId: string,
    kind: ScreenArtKind,
    sha: string,
    status: 'active' | 'quarantined' = 'active',
  ) {
    this.rows.push({
      id: `seed-${this.rows.length}`,
      orgId,
      sha,
      inputSha: `in-${sha}`,
      r2Key: `orgs/${orgId}/screen-art/seed.webp`,
      kind,
      contentType: 'image/webp',
      width: 1280,
      height: 720,
      bytes: 10,
      name: 'Seed',
      focus: { x: 50, y: 50 },
      createdBy: { type: 'user', id: 'u1' },
      createdAt: 1,
      status,
    });
  }
}

function artOf(row: NewScreenArtRow & { status: 'active' | 'quarantined' }): ScreenArt {
  return {
    id: row.id,
    kind: row.kind,
    sha: row.sha,
    contentType: row.contentType,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    name: row.name,
    focus: row.focus,
    status: row.status,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

/** Records what the key mail adapter would receive. */
export function fakeHooks(options: { noticeFails?: Error } = {}) {
  const mail: ScreenArtUploadRecord[] = [];
  const hooks: ScreenArtUploadHooks = {
    async noticeKeyUpload(record) {
      if (options.noticeFails) throw options.noticeFails;
      mail.push(record);
    },
  };
  return { hooks, mail };
}

/** Records calls; `info` and `toWebp` answer as set. */
export function fakeImages(options: {
  info?: Awaited<ReturnType<ScreenArtImages['info']>> | Error;
  out?: Uint8Array | ((quality: number) => Uint8Array);
  outError?: Error;
}) {
  const calls = { info: 0, toWebp: [] as number[], toPng: 0 };
  const images: ScreenArtImages = {
    async info() {
      calls.info++;
      if (options.info instanceof Error) throw options.info;
      return options.info ?? { width: 1920, height: 1080, format: 'image/jpeg' };
    },
    async toWebp(_bytes, { quality }) {
      calls.toWebp.push(quality);
      if (options.outError) throw options.outError;
      const out = options.out ?? new Uint8Array();
      return typeof out === 'function' ? out(quality) : out;
    },
    async toPng() {
      calls.toPng++;
      if (options.outError) throw options.outError;
      const out = options.out ?? new Uint8Array();
      return typeof out === 'function' ? out(0) : out;
    },
  };
  return { images, calls };
}

const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const ascii = (s: string) => [...s].map((ch) => ch.charCodeAt(0));
const chunk = (type: string, body: number[]) => [
  ...ascii(type),
  ...le32(body.length),
  ...body,
  ...(body.length & 1 ? [0] : []),
];

/** A WebP container: lossless frame of `width` x `height`, optional VP8X flags and extra chunks. */
export function webp(options: {
  width?: number;
  height?: number;
  flags?: number;
  extra?: string[];
  pad?: number;
}): Uint8Array {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const bits = (width - 1) | ((height - 1) << 14);
  const frame = chunk('VP8L', [0x2f, ...le32(bits), ...new Array(options.pad ?? 0).fill(1)]);
  const x24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
  const head =
    options.flags === undefined
      ? []
      : chunk('VP8X', [options.flags, 0, 0, 0, ...x24(width - 1), ...x24(height - 1)]);
  const extra = (options.extra ?? []).flatMap((type) => chunk(type, [0, 0, 0, 0]));
  const body = [...ascii('WEBP'), ...head, ...extra, ...frame];
  return new Uint8Array([...ascii('RIFF'), ...le32(body.length), ...body]);
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const pngChunk = (type: string, body: number[] = []) => [
  ...be32(body.length),
  ...ascii(type),
  ...body,
  0,
  0,
  0,
  0,
];

/** The chunk layout of a PNG with a real IHDR, enough for the animation and size reads (no CRCs). */
export function pngLike(animated: boolean, width = 1920, height = 1080): Uint8Array {
  return new Uint8Array([
    ...PNG_SIGNATURE,
    ...pngChunk('IHDR', [...be32(width), ...be32(height), 8, 2, 0, 0, 0]),
    ...(animated ? pngChunk('acTL') : []),
    ...pngChunk('IDAT'),
    ...pngChunk('IEND'),
  ]);
}

export const jpegLike = (): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
export const text = (value: string): Uint8Array => new TextEncoder().encode(value);

const be32Of = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A PNG chunk with its real length and CRC. */
export function crcChunk(type: string, body: number[] = []): number[] {
  const typed = new Uint8Array([...ascii(type), ...body]);
  return [...be32Of(body.length), ...typed, ...be32Of(crc32(typed))];
}

/** A PNG whose chunks all carry valid CRCs: colour type 6 (RGBA) unless set. */
export function realPng(
  options: { width?: number; height?: number; colorType?: number; extra?: number[][] } = {},
): Uint8Array {
  const { width = 256, height = 256, colorType = 6, extra = [] } = options;
  return new Uint8Array([
    ...PNG_SIGNATURE,
    ...crcChunk('IHDR', [...be32Of(width), ...be32Of(height), 8, colorType, 0, 0, 0]),
    ...extra.flat(),
    ...crcChunk('IDAT', [1, 2, 3, 4]),
    ...crcChunk('IEND'),
  ]);
}
