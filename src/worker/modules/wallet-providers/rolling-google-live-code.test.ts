import { describe, expect, it } from 'vitest';
import { encodePng } from '../../../passkit/stamps/png.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import {
  googleAlternateText,
  withLiveCodeHero,
  withLiveCodeModule,
} from './rolling-google-live-code.ts';

const proj = (extra: Record<string, unknown> = {}) => extra as unknown as GoogleGenericProjection;
const modules = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, body: `b${i}` }));

describe('google LiveCode alternateText', () => {
  it('is the human number only', () => {
    expect(
      googleAlternateText(proj({ barcode: { value: 'PSECRET', alternateText: 'E-1042' } })),
    ).toBe('E-1042');
  });
  it('is empty with no number, or when the text is the scan code itself', () => {
    expect(googleAlternateText(proj({ barcode: { value: 'PSECRET' } }))).toBe('');
    expect(googleAlternateText(proj({}))).toBe('');
    expect(
      googleAlternateText(proj({ barcode: { value: 'PSECRET', alternateText: 'PSECRET' } })),
    ).toBe('');
  });
});

describe('google LiveCode module', () => {
  it('is the first text module and keeps the template modules', () => {
    const { projection, dropped } = withLiveCodeModule(proj({ textModulesData: modules(3) }));
    const list = projection.textModulesData as { id: string; header?: string }[];
    expect(list.map((m) => m.id)).toEqual(['live-code', 'f0', 'f1', 'f2']);
    expect(list[0]?.header).toBe('LiveCode');
    expect(dropped).toBeUndefined();
  });
  it('stays within the 10-module cap, drops the last template module and says so', () => {
    const { projection, dropped } = withLiveCodeModule(proj({ textModulesData: modules(10) }));
    const list = projection.textModulesData as { id: string }[];
    expect(list).toHaveLength(10);
    expect(list[0]?.id).toBe('live-code');
    expect(list.at(-1)?.id).toBe('f8');
    expect(dropped).toContain('f9');
  });
  it('works with no template modules and does not duplicate itself', () => {
    const once = withLiveCodeModule(proj({})).projection;
    const twice = withLiveCodeModule(once).projection;
    expect(twice.textModulesData).toHaveLength(1);
  });
});

function fakeCtx() {
  const store = new Map<string, { bytes: Uint8Array; customMetadata?: Record<string, string> }>();
  const BUCKET = {
    async head(k: string) {
      return store.get(k) ? { customMetadata: store.get(k)?.customMetadata } : null;
    },
    async get(k: string) {
      const o = store.get(k);
      return o
        ? { customMetadata: o.customMetadata, arrayBuffer: async () => o.bytes.slice().buffer }
        : null;
    },
    async put(k: string, bytes: Uint8Array, o: { customMetadata?: Record<string, string> }) {
      store.set(k, { bytes, customMetadata: o.customMetadata });
    },
  };
  const warns: string[] = [];
  const ctx = {
    env: { BUCKET },
    log: { warn: (e: string) => warns.push(e), info: () => undefined, error: () => undefined },
  } as unknown as ServiceContext;
  return { ctx, store, warns };
}

const SOURCE = 'a'.repeat(64);
const heroProjection = proj({
  heroImage: { sourceUri: { uri: `https://pb.test/w/i/${SOURCE}.png` } },
});

async function seedHero(f: ReturnType<typeof fakeCtx>) {
  const width = 1032;
  const height = 336;
  const data = new Uint8ClampedArray(width * height * 4).fill(30);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  f.store.set(`wallet-art/${SOURCE}`, {
    bytes: encodePng({ width, height, data } as never),
    customMetadata: { kind: 'template-art' },
  });
}

describe('google LiveCode hero', () => {
  it('draws the lockup into a content-keyed copy and points the hero at it', async () => {
    const f = fakeCtx();
    await seedHero(f);
    const out = await withLiveCodeHero(f.ctx, 'org', heroProjection);
    const uri = (out.heroImage as { sourceUri: { uri: string } }).sourceUri.uri;
    expect(uri).toMatch(/^https:\/\/pb\.test\/w\/i\/[0-9a-f]{64}\.png$/u);
    expect(uri).not.toContain(SOURCE);
    const key = `wallet-art/${/([0-9a-f]{64})\.png$/u.exec(uri)?.[1]}`;
    expect(f.store.get(key)?.customMetadata?.kind).toBe('template-art');
    // Stored again for the same hero: the stored copy is reused.
    const again = await withLiveCodeHero(f.ctx, 'org', heroProjection);
    expect(again).toEqual(out);
    expect(f.store.size).toBe(2);
  });
  it('a pass with no hero gets no lockup', async () => {
    const f = fakeCtx();
    const bare = proj({ header: 'x' });
    expect(await withLiveCodeHero(f.ctx, 'org', bare)).toBe(bare);
    expect(f.store.size).toBe(0);
  });
  it('a hero that is not stored template art ships as it was and is logged', async () => {
    const f = fakeCtx();
    expect(await withLiveCodeHero(f.ctx, 'org', heroProjection)).toBe(heroProjection);
    const elsewhere = proj({ heroImage: { sourceUri: { uri: 'https://cdn.test/h.png' } } });
    expect(await withLiveCodeHero(f.ctx, 'org', elsewhere)).toBe(elsewhere);
  });
});
