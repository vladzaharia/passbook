import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, linkToken } from '../../../../test/helpers/index.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { seedBundlePrincipal } from '../bundles/test-auth-fixtures.ts';
import { hashOf, LIST, type RosterBody } from '../scan/offline-test-fixtures.ts';
import { key, ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { checkKeys } from '../status/checks-keys.ts';
import { printCodeGlobalRefs, printCodeRefs } from './codes.ts';
import { claimablePrint } from './repo-claims.ts';

let kit: ScanKit;
let tpl: string;
let headers: Record<string, string>;
let app: ReturnType<typeof createApp>;
const json = { 'content-type': 'application/json' };
const env = () => kit.env as unknown as Record<string, string | undefined>;
const rootOf = (n: number) => btoa(String(n).repeat(32));

let saved: Record<string, string | undefined> = {};
const ENV_KEYS = /^(KEK_V\d+|MAC_KEY_VERSION|MAC_KEY_VERSION_PREVIOUS|PRINT_CODE_MIN_VERSION)$/;
beforeAll(async () => {
  kit = await setupScanKit();
  saved = Object.fromEntries(Object.entries(env()).filter(([k]) => ENV_KEYS.test(k)));
  tpl = await kit.scanTemplate('Tickets', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const fake = fakeAuth(ORIGIN);
  app = createApp({ stores: fake.stores, clock: kit.clock });
  headers = fake.admin();
  await seedBundlePrincipal(kit, fake, headers);
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
});

afterEach(() => {
  for (const k of Object.keys(env())) if (ENV_KEYS.test(k)) delete env()[k];
  Object.assign(env(), saved);
});

const call = (method: string, path: string, body?: unknown) =>
  app.request(
    `${ORIGIN}/api/v1${path}`,
    {
      method,
      headers: { ...headers, ...json },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    kit.env,
  );
const printable = async () => {
  const pass = await kit.scanPass(tpl, {}, {});
  expect(
    (
      await app.request(
        `${ORIGIN}/api/v1/passes/${pass.id}/channels`,
        {
          method: 'PUT',
          headers: { ...headers, ...json },
          body: JSON.stringify({ channels: { paper: 'on' } }),
        },
        kit.env,
      )
    ).status,
  ).toBe(200);
  return pass;
};
const mint = async (passId: string) =>
  (await (await call('POST', `/passes/${passId}/prints`)).json()) as { id: string; code: string };
const versionOf = async (printId: string) =>
  (
    await all<{ code_key_version: number }>(
      kit.env.DB,
      'SELECT code_key_version FROM pass_prints WHERE id = ?',
      [printId],
    )
  )[0]?.code_key_version;
const resolve = async (s: { headers: Record<string, string> }, code: string) =>
  (await (
    await kit.post(s.headers, '/resolve', {
      idempotencyKey: key(),
      input: { code, method: 'camera' },
      clientTs: kit.clock.now(),
    })
  ).json()) as ScanOutcome;

/** Rotates the way an operator does: add KEK_V<n>, make it current. */
const addRoot = (n: number) => {
  env()[`KEK_V${n}`] = rootOf(n);
  env().MAC_KEY_VERSION = String(n);
  env().MAC_KEY_VERSION_PREVIOUS = String(n - 1);
};
const dropRoot = (n: number) => {
  delete env()[`KEK_V${n}`];
};

describe('print code key versions', () => {
  it('stores the current version on a new print, and an old print keeps verifying after the root moves on', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const pass = await printable();
    const old = await mint(pass.id);
    expect(await versionOf(old.id)).toBe(1);

    addRoot(2);
    expect((await resolve(s, old.code)).kind).not.toBe('refused');
    const other = await printable();
    const fresh = await mint(other.id);
    expect(await versionOf(fresh.id)).toBe(2);
    expect((await resolve(s, fresh.code)).kind).not.toBe('refused');
    // Lookups try every live version.
    expect(await printCodeRefs(kit.env, 'org-1', 'live', fresh.code)).toHaveLength(2);
    expect(await printCodeGlobalRefs(kit.env, fresh.code)).toHaveLength(2);
    expect(await printCodeRefs(kit.env, 'org-1', 'live', 'not a code')).toEqual([]);
  });

  it('stops resolving a print once its version is removed from env', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    addRoot(3);
    const pass = await printable();
    const under3 = await mint(pass.id);
    expect(await versionOf(under3.id)).toBe(3);
    expect((await resolve(s, under3.code)).kind).not.toBe('refused');
    addRoot(4);
    dropRoot(3);
    expect(await resolve(s, under3.code)).toMatchObject({ kind: 'refused', card: null });
  });

  it('moves a print to the current version on reprint, and on reopening a retired one', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    addRoot(5);
    const pass = await printable();
    const first = await mint(pass.id);
    expect(await versionOf(first.id)).toBe(5);
    addRoot(6);
    const second = await mint(pass.id);
    expect(second.code).not.toBe(first.code);
    expect(await versionOf(second.id)).toBe(6);
    expect(await resolve(s, first.code)).toMatchObject({
      kind: 'refused',
      reason: 'print_replaced',
    });
    expect((await resolve(s, second.code)).kind).not.toBe('refused');

    // Retire 6 while it is the print's version: an admin mint always replaces.
    addRoot(7);
    dropRoot(6);
    const reopened = await call('POST', `/passes/${pass.id}/prints`);
    expect(reopened.status).toBe(200);
    const third = (await reopened.json()) as { id: string; code: string };
    expect(third.id).not.toBe(second.id);
    expect(await versionOf(third.id)).toBe(7);
    expect((await resolve(s, third.code)).kind).not.toBe('refused');
  });
});

describe('print code floor', () => {
  it('stops a v1 print resolving once PRINT_CODE_MIN_VERSION is 2, and resolves it again when unset', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const pass = await printable();
    const old = await mint(pass.id);
    expect(await versionOf(old.id)).toBe(1);
    addRoot(2);
    expect((await resolve(s, old.code)).kind).not.toBe('refused');
    env().PRINT_CODE_MIN_VERSION = '2';
    expect(await resolve(s, old.code)).toMatchObject({ kind: 'refused', card: null });
    const again = await mint(pass.id);
    expect(await versionOf(again.id)).toBe(2);
    expect((await resolve(s, again.code)).kind).not.toBe('refused');
    delete env().PRINT_CODE_MIN_VERSION;
    expect((await resolve(s, again.code)).kind).not.toBe('refused');
  });

  it('refuses a malformed floor only for a print code, not for any other input', async () => {
    env().PRINT_CODE_MIN_VERSION = 'two';
    expect(await printCodeRefs(kit.env, 'org-1', 'live', 'ABC')).toEqual([]);
    expect(await printCodeGlobalRefs(kit.env, 'ABC')).toEqual([]);
    const pass = await printable();
    delete env().PRINT_CODE_MIN_VERSION;
    const p = await mint(pass.id);
    env().PRINT_CODE_MIN_VERSION = 'two';
    await expect(printCodeRefs(kit.env, 'org-1', 'live', p.code)).rejects.toMatchObject({
      code: 'MAC_ROOT_UNAVAILABLE',
    });
  });

  it('does not mint under a version below the floor', async () => {
    const pass = await printable();
    env().PRINT_CODE_MIN_VERSION = '2';
    const res = await call('POST', `/passes/${pass.id}/prints`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'PRINT_CODE_UNAVAILABLE' });
  });

  it('a claim finds no print under a retired version', async () => {
    const pass = await printable();
    const old = await mint(pass.id);
    addRoot(2);
    expect(
      await claimablePrint(kit.env.DB, await printCodeGlobalRefs(kit.env, old.code)),
    ).toMatchObject({
      id: old.id,
    });
    env().PRINT_CODE_MIN_VERSION = '2';
    expect(
      await claimablePrint(kit.env.DB, await printCodeGlobalRefs(kit.env, old.code)),
    ).toBeNull();
  });
});

describe('reopening a retired print', () => {
  const holderPost = (token: string, path = '') =>
    app.request(
      `${ORIGIN}/p/${token}/print${path}`,
      { method: 'POST', headers: { origin: ORIGIN } },
      kit.env,
    );

  it('a holder opening a print they made reprints it under the current version', async () => {
    const pass = await printable();
    const token = await linkToken(kit.env, pass as never);
    const first = (await (await holderPost(token)).json()) as { id: string; code: string };
    expect(await versionOf(first.id)).toBe(1);
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    const r2 = await holderPost(token);
    const again = (await r2.json()) as { id: string; code: string };
    expect(again.id).not.toBe(first.id);
    expect(await versionOf(again.id)).toBe(2);
    // Opened a second time it is the same print: nothing is retired any more.
    expect(((await (await holderPost(token)).json()) as { id: string }).id).toBe(again.id);
  });

  it('a holder cannot reopen a staff-issued retired print', async () => {
    const pass = await printable();
    const token = await linkToken(kit.env, pass as never);
    const staff = await mint(pass.id);
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    const res = await holderPost(token);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'PRINT_STAFF_ISSUED' });
    expect(await versionOf(staff.id)).toBe(1);
  });

  it('the holder print page shows nothing for a retired print', async () => {
    const pass = await printable();
    const token = await linkToken(kit.env, pass as never);
    await holderPost(token);
    const page = async () =>
      (
        await app.request(`${ORIGIN}/p/${token}/print`, { headers: { origin: ORIGIN } }, kit.env)
      ).text();
    const before = await page();
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    expect(await page()).not.toBe(before);
  });

  it('a bulk print re-mints a print under a retired version', async () => {
    const pass = await printable();
    const old = await mint(pass.id);
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    const res = await call('POST', '/passes/bulk-print', { ids: [pass.id], orgId: kit.org.id });
    expect(res.status).toBeLessThan(300);
    const active = await all<{ id: string; code_key_version: number }>(
      kit.env.DB,
      "SELECT id, code_key_version FROM pass_prints WHERE pass_id = ? AND status = 'active'",
      [pass.id],
    );
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ code_key_version: 2 });
    expect(active[0]?.id).not.toBe(old.id);
  });
});

describe('bulk print with oldKey', () => {
  it('re-mints only the prints under an older key version, and the old code stops resolving', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    const a = await printable();
    const oldA = await mint(a.id);
    addRoot(2);
    const b = await printable();
    const newB = await mint(b.id);
    expect(await versionOf(newB.id)).toBe(2);
    const res = await call('POST', '/passes/bulk-print', {
      ids: [a.id, b.id],
      orgId: kit.org.id,
      oldKey: true,
    });
    expect(res.status).toBe(202);
    const started = (await res.json()) as {
      count: number;
      skipped: { id: string; code: string }[];
    };
    expect(started.count).toBe(1);
    expect(started.skipped).toEqual([{ id: b.id, code: 'PRINT_CURRENT' }]);
    const active = (id: string) =>
      all<{ id: string; code_key_version: number }>(
        kit.env.DB,
        "SELECT id, code_key_version FROM pass_prints WHERE pass_id = ? AND status = 'active'",
        [id],
      );
    const [aNow] = await active(a.id);
    expect(aNow?.code_key_version).toBe(2);
    expect(aNow?.id).not.toBe(oldA.id);
    expect((await active(b.id))[0]?.id).toBe(newB.id);
    expect(await resolve(s, oldA.code)).toMatchObject({ kind: 'refused' });
    expect((await resolve(s, newB.code)).kind).not.toBe('refused');
  });
});

describe('the offline roster and the floor', () => {
  const rosterOf = async (door: { headers: Record<string, string> }, since?: number) =>
    (await (
      await kit.get(door.headers, since === undefined ? '/roster' : `/roster?since=${since}`)
    ).json()) as RosterBody;

  it('leaves out a print below the floor, and tells a device that holds it to drop it', async () => {
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await printable();
    const old = await mint(pass.id);
    const h = await hashOf(old.code);
    const held = await rosterOf(door);
    expect(held.entries.find((e) => e.h === h)).toMatchObject({ status: 'active' });

    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    // The floor writes no row: the pass is not newer than the device's list.
    await run(kit.env.DB, 'UPDATE passes SET modified_at = 1 WHERE id = ?', [pass.id]);
    const fresh = await rosterOf(door);
    expect(fresh.entries.some((e) => e.h === h)).toBe(false);
    const delta = await rosterOf(door, kit.clock.now() + 60_000);
    expect(delta.entries.find((e) => e.h === h)).toMatchObject({ status: 'voided' });
  });
});

describe('Status after a floor', () => {
  it('counts active prints under a retired version and goes degraded until they are re-minted', async () => {
    const pass = await printable();
    await mint(pass.id);
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '2';
    const ctx = () => createServiceContext(kit.env, { clock: kit.clock });
    const before = await checkKeys(ctx());
    expect(before.state).toBe('degraded');
    expect((before.data as { printsRetired: number }).printsRetired).toBeGreaterThan(0);
    await run(
      kit.env.DB,
      "UPDATE pass_prints SET status = 'voided', voided_at = 1, void_cause = 'replaced' WHERE status = 'active'",
    );
    expect((await checkKeys(ctx())).data).toMatchObject({ printsRetired: 0 });
  });

  it('fails on a floor above the current version', async () => {
    addRoot(2);
    env().PRINT_CODE_MIN_VERSION = '3';
    const s = await checkKeys(createServiceContext(kit.env, { clock: kit.clock }));
    expect(s.state).toBe('failing');
    expect(s.detail).toContain('PRINT_CODE_MIN_VERSION');
  });
});
