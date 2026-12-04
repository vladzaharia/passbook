import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KEY_USER } from './fake-pocket.ts';
import { captureLogs, ctx, ledger, resetLedger, rows, seedGrant, setup } from './harness.ts';

beforeEach(resetLedger);

const MIN = 61_000;
const person = (over = {}) => ctx({ actor: { kind: 'user', id: 'admin-1' }, ...over });
type World = Awaited<ReturnType<typeof world>>;

async function world(patch = {}, n = 3) {
  const s = setup('v2', patch);
  s.pocket.addUser(KEY_USER);
  for (let i = 0; i < n; i++) {
    s.pocket.addUser(`m${i}`, { groups: ['g-dev'] });
    await seedGrant(`m${i}`);
  }
  await s.api.health();
  return s;
}
const add = (s: World, subject: string, ref: string, over = {}) =>
  s.api.setProtectedMember(subject, 'platform_admin', true, person({ ref, ...over }));
const groupsOf = (s: World, id: string) => s.pocket.s.users.get(id)?.groups;
const putFails = (s: World, status: number) => {
  s.pocket.s.failWith = { match: /^PUT .*user-groups/, status };
};
/** Fails the nth GET of a user's groups: 1 is the first read, 2 the fresh read, 3 the read-back. */
function failGroupRead(s: World, nth: number) {
  let reads = 0;
  const orig = s.deps.fetch;
  s.deps.fetch = (async (url: string, init?: RequestInit) =>
    String(url).endsWith('/users/m0/groups') && ++reads === nth
      ? new Response('{}', { status: 500 })
      : orig(url, init)) as typeof fetch;
}
const refunded = async () => (await ledger()).filter((r) => r.status === 'REFUNDED');
/** Two more adds after one that failed to confirm: the burst of 3 trips on the third only if that one counted. */
async function failedAddCounts(s: World) {
  s.clock.now += MIN;
  await add(s, 'm1', 'b1');
  s.clock.now += MIN;
  await expect(add(s, 'm2', 'b2')).rejects.toThrow(/^IDP_BREAKER/);
  expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_admin' }]);
}

describe('an admin add whose PUT went out counts, whatever came back', () => {
  it('a PUT answered 503 is ledgered, not refunded, and counts toward the burst', async () => {
    const s = await world();
    putFails(s, 503);
    await expect(add(s, 'm0', 'a0')).rejects.toThrow();
    s.pocket.s.failWith = undefined;
    expect(await refunded()).toHaveLength(0);
    await failedAddCounts(s);
  });
  it('a failed read-back is not refunded and counts toward the burst', async () => {
    const s = await world();
    failGroupRead(s, 3);
    await expect(add(s, 'm0', 'a0')).rejects.toThrow();
    expect(groupsOf(s, 'm0')).toEqual(['g-dev', 'g-admins']);
    expect(await refunded()).toHaveLength(0);
    await failedAddCounts(s);
  });
  it('a drifted read-back is not refunded and counts toward the burst', async () => {
    const s = await world();
    s.pocket.s.putTransform = (ids) => ids.filter((id) => id !== 'g-admins');
    await expect(add(s, 'm0', 'a0')).rejects.toThrow(/^IDP_DRIFT/);
    s.pocket.s.putTransform = undefined;
    expect(await refunded()).toHaveLength(0);
    await failedAddCounts(s);
  });
  it('the same ref retries the same change, and refuses a different one', async () => {
    const s = await world();
    putFails(s, 503);
    await expect(add(s, 'm0', 'one')).rejects.toThrow();
    s.pocket.s.failWith = undefined;
    s.clock.now += MIN;
    await expect(add(s, 'm0', 'one')).resolves.toMatchObject({ result: 'added' });
    s.clock.now += MIN;
    await expect(add(s, 'm1', 'one')).rejects.toThrow(/^IDP_BREAKER/);
  });
});

describe('an admin add that never went out gives its budget back', () => {
  it('a PUT never sent (refused earlier) leaves a refund row and counts nowhere', async () => {
    const s = await world({}, 3);
    s.pocket.s.users.get('m0')!.emailVerified = false;
    for (let i = 0; i < 4; i++) {
      s.clock.now += MIN;
      await expect(add(s, 'm0', `f${i}`)).rejects.toThrow(/^IDP_REFUSED/);
    }
    for (let i = 1; i < 3; i++) {
      s.clock.now += MIN;
      await expect(add(s, `m${i}`, `ok${i}`)).resolves.toMatchObject({ result: 'added' });
    }
    expect(await rows('idp_freezes')).toHaveLength(0);
  });
  it('a read that fails before the PUT is refunded', async () => {
    const s = await world();
    failGroupRead(s, 2);
    await expect(add(s, 'm0', 'a0')).rejects.toThrow();
    expect(groupsOf(s, 'm0')).toEqual(['g-dev']);
    expect(await refunded()).toHaveLength(1);
    s.deps.fetch = s.pocket.fetch;
    s.clock.now += MIN;
    for (let i = 0; i < 2; i++) {
      await add(s, `m${i}`, `n${i}`);
      s.clock.now += MIN;
    }
    await expect(add(s, 'm2', 'n2')).rejects.toThrow(/^IDP_BREAKER/);
  });
});

describe('WRITE_MODE is not live', () => {
  it('simulated admin adds spend no add budget and never freeze', async () => {
    const s = await world({ WRITE_MODE: 'dry_run' });
    for (let i = 0; i < 3; i++) {
      await expect(add(s, `m${i}`, `r${i}`)).resolves.toEqual({ result: 'added', dryRun: true });
      s.clock.now += MIN;
    }
    expect(s.pocket.writes()).toHaveLength(0);
    expect((await ledger()).filter((r) => r.bucket === 'admin_change')).toHaveLength(0);
    expect(await rows('idp_freezes')).toHaveLength(0);
  });
});

describe('a refund that cannot be written', () => {
  const failRefunds = () =>
    env.DB.exec(
      "CREATE TRIGGER no_refund BEFORE INSERT ON idp_calls WHEN NEW.status = 'REFUNDED' BEGIN SELECT RAISE(ABORT, 'no refund'); END",
    );
  const allow = () => env.DB.exec('DROP TRIGGER IF EXISTS no_refund');

  it('keeps the original refusal and alerts', async () => {
    const s = await world();
    s.pocket.s.users.get('m0')!.emailVerified = false;
    await failRefunds();
    try {
      const { lines, error } = await captureLogs(() => add(s, 'm0', 'x'));
      expect(String(error)).toMatch(/^IdpError: IDP_REFUSED/);
      expect(lines.join('\n')).toContain('binding.ledger_write_failed');
    } finally {
      await allow();
    }
  });
  it('keeps an already result', async () => {
    const s = await world();
    s.pocket.s.users.get('m0')!.groups = ['g-dev', 'g-admins'];
    await failRefunds();
    try {
      const { lines, result } = await captureLogs(() => add(s, 'm0', 'x'));
      expect(result).toMatchObject({ result: 'already' });
      expect(lines.join('\n')).toContain('binding.ledger_write_failed');
    } finally {
      await allow();
    }
  });
});

describe('BREAKER_BURST_ADMIN_CHANGES warning', () => {
  it('fires once per isolate however often the config is parsed', async () => {
    vi.resetModules();
    const { parseCaps } = await import('../../workers/polaris-binding/src/breaker.ts');
    const { lines } = await captureLogs(async () => {
      for (let i = 0; i < 3; i++) parseCaps({ BREAKER_BURST_ADMIN_CHANGES: '1' }, new Set());
    });
    expect(lines.filter((l) => l.includes('binding.config_ignored'))).toHaveLength(1);
  });
});
