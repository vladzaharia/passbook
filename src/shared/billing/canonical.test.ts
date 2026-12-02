import { describe, expect, it } from 'vitest';
import { CATALOG_V1 as catalog } from '../catalog/v1.ts';
import { canonicalJson, ratingInputHash, ratingInputText } from './canonical.ts';
import { SIM_OVERLAY } from './rate/fixtures/index.ts';
import type { RateInput } from './rate/types.ts';

const input = (x: Partial<RateInput> = {}): RateInput => ({
  catalog,
  plan: 'starter',
  interval: 'month',
  days: 31,
  usage: { live_passes: 3000, passes_issued: 6000, emails: 4000 },
  at: 1_000,
  ...x,
});
const parts = (x: Partial<RateInput> = {}) => ({ closing: input(x), opening: input({ days: 30 }) });

describe('canonicalJson', () => {
  it('sorts keys and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [2, { z: 1, y: 2 }] } })).toBe(
      '{"a":{"c":[2,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('refuses a number that is not finite', () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(RangeError);
  });
});

describe('ratingInputHash', () => {
  it('is 64 hex characters and stable', async () => {
    const h = await ratingInputHash(parts());
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await ratingInputHash(parts())).toBe(h);
  });

  it('does not move with key order', async () => {
    const a = parts();
    const b = {
      opening: { ...a.opening, usage: { emails: 4000, passes_issued: 6000, live_passes: 3000 } },
      closing: { usage: { emails: 4000, live_passes: 3000, passes_issued: 6000 }, ...a.closing },
    };
    expect(await ratingInputHash(b)).toBe(await ratingInputHash(a));
  });

  it('does not move with the order of add-ons, credits or adjustments', async () => {
    const addons = [
      { id: 'desk-approvals', quantity: 1 },
      { id: 'kiosk-walk-ins', quantity: 2 },
    ];
    const credits = [
      { id: 'a', amountMinor: 5, createdAt: 0, expiresAt: null },
      { id: 'b', amountMinor: 6, createdAt: 1, expiresAt: null },
    ];
    const adj = [
      { amountMinor: 1, sourceId: 's1', sourceRevision: 1 },
      { amountMinor: 2, sourceId: 's2', sourceRevision: 1 },
    ];
    const one = { ...parts({ addons, credits }), adjustments: adj };
    const two = {
      ...parts({ addons: [...addons].reverse(), credits: [...credits].reverse() }),
      adjustments: [...adj].reverse(),
    };
    expect(await ratingInputHash(two)).toBe(await ratingInputHash(one));
  });

  it('changes with one usage unit', async () => {
    const h = await ratingInputHash(parts());
    const more = parts({ usage: { live_passes: 3001, passes_issued: 6000, emails: 4000 } });
    expect(await ratingInputHash(more)).not.toBe(h);
  });

  it('changes with the catalog version, the plan and an adjustment', async () => {
    const h = await ratingInputHash(parts());
    expect(
      await ratingInputHash(parts({ catalog: { ...catalog, version: catalog.version + 1 } })),
    ).not.toBe(h);
    expect(await ratingInputHash(parts({ plan: 'standard' }))).not.toBe(h);
    const adj = [{ amountMinor: 1, sourceId: 's', sourceRevision: 1 }];
    expect(await ratingInputHash({ ...parts(), adjustments: adj })).not.toBe(h);
  });

  it('holds the catalog by version, not by content', () => {
    const t = ratingInputText(parts());
    expect(t).toContain(`"catalogVersion":${catalog.version}`);
    expect(t).not.toContain('"catalog"');
  });

  it('holds the overlay by id and revision, and needs the revision', async () => {
    const withOverlay = parts({ overlay: SIM_OVERLAY });
    expect(() => ratingInputText(withOverlay)).toThrow(RangeError);
    const t = ratingInputText({ ...withOverlay, overlayRevision: 3 });
    expect(t).toContain(`"overlay":{"id":"${SIM_OVERLAY.id}","revision":3}`);
    const h3 = await ratingInputHash({ ...withOverlay, overlayRevision: 3 });
    expect(await ratingInputHash({ ...withOverlay, overlayRevision: 4 })).not.toBe(h3);
  });

  it('reads no clock: the same rows hash the same later', async () => {
    const h = await ratingInputHash(parts());
    const realNow = Date.now;
    Date.now = () => realNow() + 86_400_000;
    try {
      expect(await ratingInputHash(parts())).toBe(h);
    } finally {
      Date.now = realNow;
    }
  });
});
