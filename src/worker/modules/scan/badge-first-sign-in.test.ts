import { beforeEach, describe, expect, it } from 'vitest';
import { type Bo7Kit, bo7Kit } from './badge-bo7-fixtures.ts';

interface BadgeRead {
  id: string;
  onboarding: { firstSignInAt: number | null };
}

let t: Bo7Kit;
let a: { id: string; passId: string };
let b: { id: string; passId: string };

/** One person with two Live badges on two passes. */
beforeEach(async () => {
  t = await bo7Kit();
  const linked = await t.k.link();
  a = { id: linked.body.id, passId: linked.passId };
  const pass = await t.k.b.pass({});
  b = { id: `lb-${t.k.b.kit.fx.ids.id()}`, passId: pass.id };
  const res = await t.k.b.link(t.k.staffId, pass.id, { id: b.id });
  if (!res.ok) throw new Error('Second Live link refused.');
});

const read = async () => {
  const res = await t.asSession('live', 'GET', 'badges');
  expect(res.status).toBe(200);
  const items = ((await res.json()) as { items: BadgeRead[] }).items;
  return new Map(items.map((i) => [i.id, i.onboarding.firstSignInAt]));
};

describe('first sign-in per badge link', () => {
  it('lists both badges, neither signed in before a sign-in exists', async () => {
    const seen = await read();
    expect([...seen.keys()].sort()).toEqual([a.id, b.id].sort());
    expect(seen.get(a.id)).toBeNull();
    expect(seen.get(b.id)).toBeNull();
  });

  it('gives a sign-in to the badge it came through and not to the other link', async () => {
    await t.firstSignIn(a.passId, a.id);
    const seen = await read();
    expect(seen.get(a.id)).not.toBeNull();
    expect(seen.get(b.id)).toBeNull();
  });

  it('keeps each badge its own first sign-in time', async () => {
    await t.firstSignIn(a.passId, a.id);
    t.k.b.kit.clock.advance(60_000);
    await t.firstSignIn(b.passId, b.id);
    const seen = await read();
    expect(seen.get(a.id)).not.toBeNull();
    expect(seen.get(b.id)).toBe((seen.get(a.id) as number) + 60_000);
  });

  it('does not count a Test sign-in of the same person toward a Live badge', async () => {
    const test = await t.testBadge();
    await t.firstSignIn(test.passId, test.id, 'test');
    const seen = await read();
    expect(seen.get(a.id)).toBeNull();
    expect(seen.get(b.id)).toBeNull();
  });
});
