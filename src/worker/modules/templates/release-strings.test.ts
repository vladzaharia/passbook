import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetEntry } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const read = vi.hoisted(() => vi.fn());
vi.mock('./release-content.ts', () => ({ readReleaseAsset: (...a: unknown[]) => read(...a) }));

const { loadStrings, stringsChanges } = await import('./release-strings.ts');

const ctx = { log: { warn: vi.fn() } } as unknown as ServiceContext;
const asset = (name: string, over: Partial<AssetEntry> = {}): AssetEntry => ({
  name,
  slot: 'strings',
  scale: 1,
  locale: 'en',
  size: 10,
  sha1: `sha-${name}`,
  crc32: 0,
  source: { kind: 'inline' },
  ...over,
});
const utf8 = (s: string) => new TextEncoder().encode(s);
const utf16 = (s: string) => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) {
    out[2 + i * 2] = s.charCodeAt(i) & 0xff;
    out[3 + i * 2] = s.charCodeAt(i) >> 8;
  }
  return out;
};

beforeEach(() => {
  read.mockReset();
});

describe('loadStrings', () => {
  it('parses utf-8 and utf-16, and ignores commented entries', async () => {
    read.mockImplementation(async (_c: unknown, a: AssetEntry) =>
      a.name === 'a'
        ? utf8('"pay" = "https://evil.example";\n/* "pay" = "https://real.example"; */')
        : utf16('"pay" = "https://real.example";'),
    );
    const out = await loadStrings(ctx, { assets: [asset('a'), asset('b', { locale: 'de' })] });
    expect(out['en/a']?.entries).toEqual({ pay: 'https://evil.example' });
    expect(out['de/b']?.entries).toEqual({ pay: 'https://real.example' });
  });

  it('keeps the hash of a file it could not read', async () => {
    read.mockRejectedValue(new Error('missing'));
    const out = await loadStrings(ctx, { assets: [asset('a')] });
    expect(out['en/a']).toEqual({ sha1: 'sha-a', entries: null });
    expect(ctx.log.warn).toHaveBeenCalled();
  });

  it('does not read a file over 64 KB or invalid text', async () => {
    read.mockResolvedValue(new Uint8Array([0xff, 0xff, 0xff]));
    const out = await loadStrings(ctx, { assets: [asset('big', { size: 70000 }), asset('bad')] });
    expect(out['en/big']?.entries).toBeNull();
    expect(out['en/bad']?.entries).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('lists files past the 20-file cap by hash without reading them', async () => {
    read.mockResolvedValue(utf8('"a" = "b";'));
    const assets = Array.from({ length: 22 }, (_, i) => asset(`f${i}`));
    const out = await loadStrings(ctx, { assets });
    expect(Object.keys(out)).toHaveLength(22);
    expect(read).toHaveBeenCalledTimes(20);
    expect(out['en/f21']).toEqual({ sha1: 'sha-f21', entries: null });
  });

  it('is empty without a version', async () => {
    expect(await loadStrings(ctx, null)).toEqual({});
  });
});

describe('stringsChanges', () => {
  it('shows a file row when bytes differ and no entry says why', () => {
    const r = stringsChanges(
      { 'en/p': { sha1: 'a', entries: { x: '1' } } },
      { 'en/p': { sha1: 'b', entries: { x: '1' } } },
    );
    expect(r).toEqual([{ label: 'en/p: (file)', kind: 'changed', from: 'sha1 a', to: 'sha1 b' }]);
  });

  it('shows a file row for a file past the cap that changed, and for a new file', () => {
    const r = stringsChanges(
      { 'en/p': { sha1: 'a', entries: null } },
      { 'en/p': { sha1: 'b', entries: null }, 'fr/p': { sha1: 'c', entries: { k: 'v' } } },
    );
    expect(r.map((c) => [c.label, c.kind])).toEqual([
      ['en/p: (file)', 'changed'],
      ['fr/p: k', 'added'],
      ['fr/p: (file)', 'added'],
    ]);
  });

  it('is empty when nothing changed', () => {
    const f = { 'en/p': { sha1: 'a', entries: { x: '1' } } };
    expect(stringsChanges(f, f)).toEqual([]);
  });

  it('lists the entries of a removed file', () => {
    const r = stringsChanges({ 'de/p': { sha1: 'a', entries: { k: 'v' } } }, {});
    expect(r.map((c) => [c.label, c.kind])).toEqual([
      ['de/p: k', 'removed'],
      ['de/p: (file)', 'removed'],
    ]);
  });
});
