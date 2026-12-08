import { describe, expect, it } from 'vitest';
import {
  SCREEN_ART_LIMITS,
  ScreenArtEvidenceDeleteParamsSchema,
  ScreenArtIdParamsSchema,
  ScreenArtListReadSchema,
  ScreenArtListSchema,
  ScreenArtMarkUploadFactsSchema,
  ScreenArtPatchSchema,
  ScreenArtPosterUploadFactsSchema,
  ScreenArtPosterUploadQuerySchema,
  ScreenArtReadSchema,
  ScreenArtSchema,
} from './screen-art.ts';

const art = {
  id: '0190a0a0-0000-7000-8000-000000000001',
  kind: 'poster',
  sha: 'b'.repeat(64),
  contentType: 'image/webp',
  width: 2560,
  height: 1440,
  bytes: 900_000,
  name: 'Lobby',
  focus: { x: 50, y: 50 },
  status: 'active',
  createdBy: { type: 'api_key', id: 'k1', keyName: 'Sync' },
  createdAt: 1_700_000_000_000,
};

describe('poster upload facts', () => {
  const ok = { contentType: 'image/jpeg', bytes: 2_000_000, width: 1920, height: 1080 };
  const accepts = (facts: object) => ScreenArtPosterUploadFactsSchema.safeParse(facts).success;

  it('accepts an in-range upload', () => {
    expect(accepts(ok)).toBe(true);
  });
  it('bounds the type', () => {
    expect(accepts({ ...ok, contentType: 'image/gif' })).toBe(false);
    expect(accepts({ ...ok, contentType: 'image/svg+xml' })).toBe(false);
  });
  it('bounds the size', () => {
    expect(accepts({ ...ok, bytes: SCREEN_ART_LIMITS.poster.maxUploadBytes })).toBe(true);
    expect(accepts({ ...ok, bytes: SCREEN_ART_LIMITS.poster.maxUploadBytes + 1 })).toBe(false);
  });
  it('bounds the pixels, side, aspect and megapixels', () => {
    expect(accepts({ ...ok, width: 1000, height: 700 })).toBe(false);
    expect(accepts({ ...ok, width: 8193, height: 1080 })).toBe(false);
    expect(accepts({ ...ok, width: 8192, height: 5000 })).toBe(false);
    expect(accepts({ ...ok, width: 8000, height: 1000 })).toBe(false);
  });
});

describe('mark upload facts', () => {
  const ok = { contentType: 'image/png', bytes: 40_000, width: 512, height: 512 };
  const accepts = (facts: object) => ScreenArtMarkUploadFactsSchema.safeParse(facts).success;

  it('accepts PNG in range and nothing else', () => {
    expect(accepts(ok)).toBe(true);
    expect(accepts({ ...ok, contentType: 'image/jpeg' })).toBe(false);
  });
  it('bounds size, sides and aspect', () => {
    expect(accepts({ ...ok, bytes: 256 * 1024 + 1 })).toBe(false);
    expect(accepts({ ...ok, width: 127 })).toBe(false);
    expect(accepts({ ...ok, width: 2049 })).toBe(false);
    expect(accepts({ ...ok, width: 2048, height: 2049 })).toBe(false);
    expect(accepts({ ...ok, width: 2048, height: 2048 })).toBe(true);
    expect(accepts({ ...ok, width: 1200, height: 256 })).toBe(false);
  });
});

describe('art DTOs', () => {
  it('parses a row and a list', () => {
    expect(ScreenArtSchema.safeParse(art).success).toBe(true);
    expect(ScreenArtListSchema.safeParse({ items: [art], nextCursor: null }).success).toBe(true);
  });
  it('a reader drops keys from a newer server', () => {
    expect(ScreenArtReadSchema.parse({ ...art, later: 1 })).not.toHaveProperty('later');
  });
  it('bounds focus and the upload query', () => {
    expect(ScreenArtPatchSchema.safeParse({ focus: { x: 101, y: 0 } }).success).toBe(false);
    expect(ScreenArtPatchSchema.safeParse({ name: 'A' }).success).toBe(true);
    expect(ScreenArtPosterUploadQuerySchema.parse({ name: 'A', fx: '30' }).fx).toBe(30);
    expect(ScreenArtPosterUploadQuerySchema.safeParse({ name: 'A', fy: '101' }).success).toBe(
      false,
    );
  });
  it('accepts a key name up to 120 and reads an odd createdBy as absent', () => {
    const keyName = 'k'.repeat(120);
    expect(
      ScreenArtSchema.safeParse({ ...art, createdBy: { type: 'api_key', id: 'k1', keyName } })
        .success,
    ).toBe(true);
    expect(
      ScreenArtSchema.safeParse({
        ...art,
        createdBy: { type: 'api_key', id: 'k1', keyName: `${keyName}k` },
      }).success,
    ).toBe(false);
    expect(ScreenArtReadSchema.parse({ ...art, createdBy: 'who' }).createdBy).toBeUndefined();
  });
  it('a list read skips an unreadable item', () => {
    const list = ScreenArtListReadSchema.parse({ items: [art, { id: 1 }], nextCursor: 5 });
    expect(list.items).toHaveLength(1);
    expect(list.nextCursor).toBeNull();
  });
  it('refuses an empty patch and defaults an empty focus query', () => {
    expect(ScreenArtPatchSchema.safeParse({}).success).toBe(false);
    const query = ScreenArtPosterUploadQuerySchema.parse({ name: 'A', fx: '', fy: '' });
    expect([query.fx, query.fy]).toEqual([50, 50]);
  });
  it('reports upload refusals as image codes', () => {
    const result = ScreenArtMarkUploadFactsSchema.safeParse({
      contentType: 'image/gif',
      bytes: 10,
      width: 200,
      height: 200,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain('IMAGE_FORMAT');
  });
  it('takes the evidence ids as params', () => {
    expect(
      ScreenArtEvidenceDeleteParamsSchema.safeParse({ id: 'a', evidenceId: 'b' }).success,
    ).toBe(true);
    expect(ScreenArtEvidenceDeleteParamsSchema.safeParse({ id: 'a' }).success).toBe(false);
  });
  it('takes one id for quarantine and release, refusing a malformed one', () => {
    expect(ScreenArtIdParamsSchema.safeParse({ id: art.id }).success).toBe(true);
    expect(ScreenArtIdParamsSchema.safeParse({ id: '' }).success).toBe(false);
    expect(ScreenArtIdParamsSchema.safeParse({ id: 'x'.repeat(65) }).success).toBe(false);
    expect(ScreenArtIdParamsSchema.safeParse({}).success).toBe(false);
  });
  it('bounds a stored mark by the mark limits', () => {
    const mark = {
      ...art,
      kind: 'mark',
      contentType: 'image/png',
      width: 512,
      height: 512,
      bytes: 64 * 1024,
    };
    expect(ScreenArtSchema.safeParse(mark).success).toBe(true);
    const wide = ScreenArtSchema.safeParse({ ...mark, width: 513 });
    expect(wide.error?.issues.map((issue) => issue.message)).toContain('IMAGE_SIZE');
    const heavy = ScreenArtSchema.safeParse({ ...mark, bytes: 64 * 1024 + 1 });
    expect(heavy.error?.issues.map((issue) => issue.message)).toContain('IMAGE_BYTES');
    expect(
      ScreenArtSchema.safeParse({ ...art, bytes: SCREEN_ART_LIMITS.poster.storedMaxBytes }).success,
    ).toBe(true);
  });
});
