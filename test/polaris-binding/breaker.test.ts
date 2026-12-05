import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { claim as claimWith, DEFAULT_CAPS } from '../../workers/polaris-binding/src/breaker.ts';
import { meta } from '../../workers/polaris-binding/src/ledger.ts';
import {
  captureLogs,
  ctx,
  ledger,
  NOW,
  resetLedger,
  rows,
  seedCreated,
  seedGrant,
  setup,
} from './harness.ts';

beforeEach(resetLedger);

const claim = (
  db: D1Database,
  m: ReturnType<typeof meta>,
  use: { removals?: number; disables?: number; deletes?: number },
  at: number,
  dry = false,
) => claimWith(db, m, use, at, { caps: DEFAULT_CAPS, dry });

async function many(n: number, group = 'g-dev') {
  const s = setup();
  for (let i = 0; i < n; i++) {
    s.pocket.addUser(`u${i}`, { groups: [group] });
    await seedGrant(`u${i}`);
  }
  return s;
}

describe('breaker', () => {
  it('stops a run at 25 removals and alerts, leaving later accounts untouched', async () => {
    const s = await many(27);
    const run = ctx({ ref: 'drain-1', actor: { kind: 'system', job: 'drain' } });
    let stopped = 0;
    const logs = await captureLogs(async () => {
      for (let i = 0; i < 27; i++) {
        if (i === 20) s.clock.now += 61_000;
        try {
          await s.api.apply(`u${i}`, { remove: ['developer'] }, run);
        } catch (e) {
          if (/^IDP_BREAKER/.test(String((e as Error).message))) stopped += 1;
          else throw e;
        }
      }
    });
    expect(stopped).toBe(2);
    expect(s.pocket.s.users.get('u24')?.groups).toEqual([]);
    expect(s.pocket.s.users.get('u25')?.groups).toEqual(['g-dev']);
    expect(logs.lines.some((l) => l.includes('binding.breaker'))).toBe(true);
    expect((await ledger()).filter((r) => r.phase === 'breaker')).toHaveLength(2);
    expect(await rows('idp_breaker')).toMatchObject([
      { ref: `all:${Math.floor(s.clock.now / 600_000)}`, removals: 25 },
      { ref: `all:h:${Math.floor(s.clock.now / 3_600_000)}`, removals: 25 },
      { ref: 'drain-1', removals: 25 },
    ]);
  });

  it('counts per run: another ref has its own 25', async () => {
    const s = await many(2);
    await s.api.apply('u0', { remove: ['developer'] }, ctx({ ref: 'run-a' }));
    await s.api.apply('u1', { remove: ['developer'] }, ctx({ ref: 'run-b' }));
    expect(await rows('idp_breaker')).toMatchObject([
      { ref: expect.stringMatching(/^all:\d/), removals: 2 },
      { ref: expect.stringMatching(/^all:h:/), removals: 2 },
      { ref: 'run-a', removals: 1 },
      { ref: 'run-b', removals: 1 },
    ]);
  });

  it('a call with no ref shares one budget per method and window', async () => {
    const m = meta('apply');
    await claim(env.DB, m, { removals: 25 }, NOW);
    await expect(claim(env.DB, m, { removals: 1 }, NOW)).rejects.toThrow(/^IDP_BREAKER/);
    await claim(env.DB, m, { removals: 1 }, NOW + 600_000);
    expect(await rows('idp_breaker')).toHaveLength(5);
  });

  it('a fresh ref per run does not reset the budget: the shared one trips and freezes the binding', async () => {
    for (const ref of ['r1', 'r2'])
      await claim(env.DB, meta('apply', { ref }), { removals: 25 }, NOW);
    await expect(
      claim(env.DB, meta('apply', { ref: 'r3', actor: 'system:drain' }), { removals: 1 }, NOW),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_global' }]);
  });

  it('counts every role of one apply', async () => {
    const s = setup();
    s.pocket.addUser('u1', { groups: ['g-dev', 'g-console'] });
    await seedGrant('u1', 'developer');
    await seedGrant('u1', 'console');
    await s.api.apply('u1', { remove: ['developer', 'console'] }, ctx());
    expect(await rows('idp_breaker')).toMatchObject([
      { removals: 2, disables: 0 },
      { removals: 2, disables: 0 },
      { removals: 2, disables: 0 },
    ]);
  });

  it('stops a run at 5 disables', async () => {
    const s = setup();
    for (let i = 0; i < 6; i++) {
      s.pocket.addUser(`c${i}`, { groups: ['g-dev'] });
      await seedCreated(`c${i}`);
    }
    const run = ctx({ ref: 'offboard-1' });
    for (let i = 0; i < 5; i++) await s.api.setDisabled(`c${i}`, true, run);
    s.clock.now += 61_000;
    await expect(s.api.setDisabled('c5', true, run)).rejects.toThrow(/^IDP_BREAKER/);
    expect(s.pocket.s.users.get('c5')?.disabled).toBe(false);
    expect(await rows('idp_breaker')).toMatchObject([
      { removals: 0, disables: 5 },
      { removals: 0, disables: 5 },
      { removals: 0, disables: 5 },
    ]);
  });

  it('does not count adds, skipped removals or no-ops', async () => {
    const s = setup();
    s.pocket.addUser('u1', { groups: ['g-dev'] });
    await s.api.apply('u1', { add: ['developer'] }, ctx());
    await s.api.apply('u1', { remove: ['console'] }, ctx());
    await s.api.apply('u1', { remove: ['developer'] }, ctx());
    expect(await rows('idp_breaker')).toEqual([]);
  });

  it('a run of dry-run removals counts too, so a dry run shows the trip', async () => {
    const s = setup('v2', { WRITE_MODE: 'dry_run' });
    for (let i = 0; i < 26; i++) {
      s.pocket.addUser(`d${i}`, { groups: ['g-dev'] });
      await seedGrant(`d${i}`);
    }
    let tripped = 0;
    for (let i = 0; i < 26; i++) {
      if (i % 15 === 0) s.clock.now += 61_000;
      try {
        await s.api.apply(`d${i}`, { remove: ['developer'] }, ctx({ ref: 'dry-run-1' }));
      } catch (e) {
        if (/^IDP_BREAKER/.test(String((e as Error).message))) tripped += 1;
      }
    }
    expect(tripped).toBe(1);
    expect(s.pocket.writes()).toHaveLength(0);
  });

  it('a global trip does not spend the per-run budget', async () => {
    for (const ref of ['r1', 'r2'])
      await claim(env.DB, meta('apply', { ref }), { removals: 25 }, NOW);
    await expect(claim(env.DB, meta('apply', { ref: 'r3' }), { removals: 5 }, NOW)).rejects.toThrow(
      /^IDP_BREAKER/,
    );
    const r3 = (await rows('idp_breaker')).find((r) => r.ref === 'r3');
    expect(r3?.removals ?? 0).toBe(0);
    const all = (await rows('idp_breaker')).filter((r) => String(r.ref).startsWith('all:'));
    expect(all.map((r) => r.removals)).toEqual([50, 50]);
  });

  it('a burst across a window boundary and a steady drip both trip the hourly tier and freeze', async () => {
    const T = Math.floor(NOW / 3_600_000) * 3_600_000;
    // two full 10-minute windows back to back: 100 removals, the hour allows exactly that
    for (const [i, at] of [T + 500_000, T + 700_000].entries())
      for (const ref of [`b${i}a`, `b${i}b`])
        await claim(env.DB, meta('apply', { ref }), { removals: 25 }, at);
    await expect(
      claim(env.DB, meta('apply', { ref: 'b2', actor: 'system:x' }), { removals: 1 }, T + 800_000),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_global' }]);
  });

  it('a steady 49 per window never trips the burst cap but the hourly cap stops it', async () => {
    await resetLedger();
    const T = Math.floor(NOW / 3_600_000) * 3_600_000;
    let tripped = -1;
    for (let w = 0; w < 6 && tripped < 0; w++) {
      const at = T + w * 600_000 + 1;
      try {
        await claim(env.DB, meta('apply', { ref: `d${w}a` }), { removals: 25 }, at);
        await claim(env.DB, meta('apply', { ref: `d${w}b` }), { removals: 24 }, at);
      } catch {
        tripped = w;
      }
    }
    expect(tripped).toBe(2);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_global' }]);
  });

  it('many real group deletes in a window do not freeze, dry runs do not count, and the cap refuses without a freeze', async () => {
    for (let i = 0; i < 20; i++)
      await claim(env.DB, meta('deleteGroup', { ref: `g${i}` }), { deletes: 1 }, NOW);
    await expect(
      claim(env.DB, meta('deleteGroup', { ref: 'g20' }), { deletes: 1 }, NOW),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toEqual([]);
    // the refused call used nothing: a later window is fine
    await claim(env.DB, meta('deleteGroup', { ref: 'g21' }), { deletes: 1 }, NOW + 600_000);
    expect(await rows('idp_freezes')).toEqual([]);
  });

  it('deleteGroup: dry runs claim nothing and four real deletes do not freeze', async () => {
    const s = setup();
    for (const k of ['a1', 'a2', 'a3', 'a4']) {
      await s.api.createGroup(k, k, ctx({ ref: `mk${k}` }));
      s.clock.now += 61_000;
    }
    const dry = { ...ctx({ ref: 'dry' }), dryRun: true };
    for (let i = 0; i < 4; i++) {
      await s.api.deleteGroup('a1', { ...dry, ref: `dry${i}` });
      s.clock.now += 61_000;
    }
    expect(await rows('idp_breaker')).toEqual([]);
    for (const k of ['a1', 'a2', 'a3', 'a4']) {
      await s.api.deleteGroup(k, ctx({ ref: `del${k}` }));
      s.clock.now += 61_000;
    }
    expect(await rows('idp_freezes')).toEqual([]);
    expect((await rows('idp_groups')).every((r) => r.state === 'deleted')).toBe(true);
  });

  it('prunes shared rows older than a day', async () => {
    await claim(env.DB, meta('apply', { ref: 'old' }), { removals: 1 }, NOW);
    await claim(env.DB, meta('apply', { ref: 'new' }), { removals: 1 }, NOW + 25 * 3_600_000);
    const refs = (await rows('idp_breaker')).map((r) => String(r.ref));
    expect(refs.filter((r) => r.startsWith('all:'))).toHaveLength(2);
    expect(refs).toContain('old');
  });

  it('a dry run over the shared cap counts, ledgers and alerts but never freezes', async () => {
    const logs = await captureLogs(async () => {
      for (const ref of ['a', 'b'])
        await claim(env.DB, meta('apply', { ref }), { removals: 25 }, NOW, true);
      await expect(
        claim(env.DB, meta('apply', { ref: 'c' }), { removals: 1 }, NOW, true),
      ).rejects.toThrow(/^IDP_BREAKER/);
    });
    expect(await rows('idp_freezes')).toEqual([]);
    expect(
      logs.lines.some((l) => l.includes('binding.breaker') && l.includes('"global":true')),
    ).toBe(true);
    expect((await ledger()).filter((r) => r.phase === 'breaker')).toHaveLength(1);
  });

  it('configured caps replace the defaults, and a malformed value is unsafe config', async () => {
    const caps = {
      burst: { removals: 3, disables: 1, deletes: 1 },
      hourly: DEFAULT_CAPS.hourly,
      adminBurst: 3,
    };
    await claimWith(env.DB, meta('apply', { ref: 'x' }), { removals: 3 }, NOW, {
      caps,
      dry: false,
    });
    await expect(
      claimWith(env.DB, meta('apply', { ref: 'y' }), { removals: 1 }, NOW, { caps, dry: false }),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_global' }]);
    for (const bad of ['', '0', '-1', '1.5', 'abc', '1e3', '100001'])
      expect((await setup('v2', { BREAKER_HOURLY_REMOVALS: bad }).api.health()).unsafe).toContain(
        'env_breaker',
      );
    expect((await setup('v2', { BREAKER_BURST_DELETES: '30' }).api.health()).unsafe).not.toContain(
      'env_breaker',
    );
  });
});
