import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { decodePng, encodePng } from '../../../passkit/stamps/png.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import {
  googleAlternateText,
  withLiveCodeHero,
  withLiveCodeModule,
} from './rolling-google-live-code.ts';

const bloat = vi.hoisted(() => ({ bytes: 0 }));
vi.mock('../../../passkit/stamps/png.ts', async (orig) => {
  const real = await orig<typeof import('../../../passkit/stamps/png.ts')>();
  return {
    ...real,
    // A full-colour copy padded past the art budget: only the palette form can fit.
    encodePng: (img: Parameters<typeof real.encodePng>[0]) => {
      const png = real.encodePng(img);
      if (!bloat.bytes) return png;
      const out = new Uint8Array(png.length + bloat.bytes);
      out.set(png);
      return out;
    },
  };
});

const proj = (extra: Record<string, unknown> = {}) => extra as unknown as GoogleGenericProjection;
const modules = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, body: `b${i}` }));

describe('google LiveCode alternateText', () => {
  it('is the human number only', () => {
    expect(
      googleAlternateText(proj({ barcode: { value: 'PSECRET', alternateText: 'E-1042' } })),
    ).toBe('E-1042');
  });
  it('is empty when the text only contains the scan code', () => {
    expect(
      googleAlternateText(proj({ barcode: { value: 'PSECRET', alternateText: 'Code PSECRET' } })),
    ).toBe('');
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
  it('stays within the 10-module cap, drops the last template module and says so (uncompiled projection)', () => {
    const { projection, dropped } = withLiveCodeModule(proj({ textModulesData: modules(10) }));
    const list = projection.textModulesData as { id: string }[];
    expect(list).toHaveLength(10);
    expect(list[0]?.id).toBe('live-code');
    expect(list.at(-1)?.id).toBe('f8');
    expect(dropped).toContain('f9');
  });
  it('keeps a compiled LiveCode module with its localized text', () => {
    const own = { id: 'live-code', header: 'h', body: 'b', localizedHeader: { defaultValue: {} } };
    const out = withLiveCodeModule(proj({ textModulesData: [own, ...modules(2)] }));
    expect((out.projection.textModulesData as unknown[])[0]).toBe(own);
    expect((out.projection.textModulesData as unknown[]).length).toBe(3);
  });
  it('works with no template modules and does not duplicate itself', () => {
    const once = withLiveCodeModule(proj({})).projection;
    const twice = withLiveCodeModule(once).projection;
    expect(twice.textModulesData).toHaveLength(1);
  });
});

type Logged = { level: string; event: string; fields: Record<string, unknown> };

function fakeCtx(options: { putFails?: boolean } = {}) {
  const store = new Map<string, { bytes: Uint8Array; customMetadata?: Record<string, string> }>();
  let puts = 0;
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
      puts += 1;
      if (options.putFails) throw new Error('R2 is down');
      store.set(k, { bytes, customMetadata: o.customMetadata });
    },
  };
  const recorded: unknown[][] = [];
  const DB = {
    prepare: () => ({
      bind: (...args: unknown[]) => ({
        run: async () => {
          recorded.push(args);
          return { meta: { changes: 1 } };
        },
      }),
    }),
  };
  const logs: Logged[] = [];
  const at = (level: string) => (event: string, fields: Record<string, unknown>) =>
    logs.push({ level, event, fields });
  const ctx = {
    env: { BUCKET, DB },
    clock: { now: () => 1_700_000_000_000 },
    log: { warn: at('warn'), info: at('info'), error: at('error') },
  } as unknown as ServiceContext;
  return { ctx, store, logs, recorded, puts: () => puts };
}

const SOURCE = 'a'.repeat(64);
const heroProjection = proj({
  heroImage: { sourceUri: { uri: `https://pb.test/w/i/${SOURCE}.png` } },
});
const op = { orgId: 'org', candidateId: 'cand-1' };
const W = 1032;
const H = 336;

function seedHero(
  f: ReturnType<typeof fakeCtx>,
  paint: (x: number, y: number) => [number, number, number],
  alpha = 255,
) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const [r, g, b] = paint(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = alpha;
    }
  f.store.set(`wallet-art/${SOURCE}`, {
    bytes: encodePng({ width: W, height: H, data } as never),
    customMetadata: { kind: 'template-art' },
  });
}
const uriOf = (p: GoogleGenericProjection) =>
  (p.heroImage as { sourceUri: { uri: string } }).sourceUri.uri;
const copyOf = (f: ReturnType<typeof fakeCtx>, p: GoogleGenericProjection) => {
  const bytes = f.store.get(`wallet-art/${/([0-9a-f]{64})\.png$/u.exec(uriOf(p))?.[1]}`)?.bytes;
  if (!bytes) throw new Error('no copy');
  return bytes;
};
/** The extreme luma inside the lockup box (16,12 at the card's scale of 1032/358). */
function extreme(png: Uint8Array, pick: 'max' | 'min'): number {
  const img = decodePng(png, 2_000_000);
  const s = W / 358;
  let out = pick === 'max' ? 0 : 255;
  for (let y = Math.floor(12 * s); y < Math.ceil(34 * s); y++)
    for (let x = Math.floor(16 * s); x < Math.ceil(100 * s); x++) {
      const v = img.data[(y * img.width + x) * 4] as number;
      out = pick === 'max' ? Math.max(out, v) : Math.min(out, v);
    }
  return out;
}

describe('google LiveCode hero', () => {
  it('draws the lockup into a content-keyed copy, points the hero at it and records it for purge', async () => {
    const f = fakeCtx();
    seedHero(f, () => [30, 30, 30]);
    const out = await withLiveCodeHero(f.ctx, op, heroProjection);
    const uri = uriOf(out);
    expect(uri).toMatch(/^https:\/\/pb\.test\/w\/i\/[0-9a-f]{64}\.png$/u);
    expect(uri).not.toContain(SOURCE);
    const key = `wallet-art/${/([0-9a-f]{64})\.png$/u.exec(uri)?.[1]}`;
    expect(f.store.get(key)?.customMetadata?.kind).toBe('template-art');
    expect(f.recorded[0]).toEqual(expect.arrayContaining(['cand-1', key.slice(11)]));
    const again = await withLiveCodeHero(f.ctx, op, heroProjection);
    expect(again).toEqual(out);
    expect(f.store.size).toBe(2);
    expect(f.puts()).toBe(1);
  });
  it('takes light ink on a dark hero and dark ink on a light one', async () => {
    const dark = fakeCtx();
    seedHero(dark, () => [20, 20, 20]);
    expect(
      extreme(copyOf(dark, await withLiveCodeHero(dark.ctx, op, heroProjection)), 'max'),
    ).toBeGreaterThan(200);
    const light = fakeCtx();
    seedHero(light, () => [245, 245, 245]);
    expect(
      extreme(copyOf(light, await withLiveCodeHero(light.ctx, op, heroProjection)), 'min'),
    ).toBeLessThan(80);
  });
  it('keeps a photo hero in full colour', async () => {
    const f = fakeCtx();
    seedHero(f, (x, y) => [(x * 255) / W, (y * 255) / H, ((x + y) * 255) / (W + H)]);
    const png = copyOf(f, await withLiveCodeHero(f.ctx, op, heroProjection));
    // PNG colour type: 3 is the palette; a photo stays 2 (RGB) or 6 (RGBA).
    expect([2, 6]).toContain(png[25]);
  });
  it('falls back to the palette when full colour is over budget, and logs when it cannot', async () => {
    // Full colour over the budget drops to the palette, which is opaque-only.
    onTestFinished(() => {
      bloat.bytes = 0;
    });
    const opaqueHero = fakeCtx();
    seedHero(opaqueHero, (x, y) => [(y * 255) / H, 255 - (y * 255) / H, (x * 255) / W]);
    bloat.bytes = 400_000;
    const out = await withLiveCodeHero(opaqueHero.ctx, op, heroProjection);
    expect(uriOf(out)).not.toBe(uriOf(heroProjection));
    expect(copyOf(opaqueHero, out)[25]).toBe(3);
    // A translucent hero has no palette form: it ships as it was, with the budget code.
    const clear = fakeCtx();
    seedHero(clear, () => [30, 60, 90], 200);
    bloat.bytes = 400_000;
    expect(await withLiveCodeHero(clear.ctx, op, heroProjection)).toBe(heroProjection);
    expect(clear.logs[0]).toMatchObject({
      level: 'warn',
      fields: { code: 'WALLET_GOOGLE_HERO_OVER_BUDGET' },
    });
  });
  it('a typed class holds its hero on the class: the object gets the lockup copy', async () => {
    const f = fakeCtx();
    seedHero(f, () => [30, 30, 30]);
    const classHero = { sourceUri: { uri: `https://pb.test/w/i/${SOURCE}.png` } };
    const out = await withLiveCodeHero(f.ctx, op, proj({ header: 'x' }), classHero);
    expect(uriOf(out)).not.toContain(SOURCE);
    expect(out.header).toBe('x');
  });
  it('renders one hero once when passes issue together', async () => {
    const f = fakeCtx();
    seedHero(f, () => [30, 30, 30]);
    const outs = await Promise.all(
      Array.from({ length: 6 }, () => withLiveCodeHero(f.ctx, op, heroProjection)),
    );
    expect(new Set(outs.map(uriOf)).size).toBe(1);
    expect(f.puts()).toBe(1);
  });
  it('a pass with no hero gets no lockup', async () => {
    const f = fakeCtx();
    const bare = proj({ header: 'x' });
    expect(await withLiveCodeHero(f.ctx, op, bare)).toBe(bare);
    expect(f.store.size).toBe(0);
  });
  it('a hero that is not template art ships as it was', async () => {
    const f = fakeCtx();
    const elsewhere = proj({ heroImage: { sourceUri: { uri: 'https://cdn.test/h.png' } } });
    expect(await withLiveCodeHero(f.ctx, op, elsewhere)).toBe(elsewhere);
  });
  it('logs a missing source hero with its code and ships the hero as it was', async () => {
    const f = fakeCtx();
    expect(await withLiveCodeHero(f.ctx, op, heroProjection)).toBe(heroProjection);
    expect(f.logs).toEqual([
      expect.objectContaining({
        level: 'warn',
        fields: expect.objectContaining({ code: 'WALLET_GOOGLE_HERO_SOURCE_MISSING' }),
      }),
    ]);
  });
  it('logs a bad PNG as its own code, and a storage failure as an error', async () => {
    const bad = fakeCtx();
    bad.store.set(`wallet-art/${SOURCE}`, {
      bytes: new Uint8Array(100),
      customMetadata: { kind: 'template-art' },
    });
    expect(await withLiveCodeHero(bad.ctx, op, heroProjection)).toBe(heroProjection);
    expect(bad.logs[0]).toMatchObject({
      level: 'warn',
      fields: { code: 'WALLET_GOOGLE_HERO_BAD_PNG' },
    });
    const down = fakeCtx({ putFails: true });
    seedHero(down, () => [30, 30, 30]);
    expect(await withLiveCodeHero(down.ctx, op, heroProjection)).toBe(heroProjection);
    expect(down.logs[0]).toMatchObject({
      level: 'error',
      fields: { code: 'WALLET_GOOGLE_HERO_STORE' },
    });
  });
});
