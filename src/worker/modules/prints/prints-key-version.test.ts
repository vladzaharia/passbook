import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { seedBundlePrincipal } from '../bundles/test-auth-fixtures.ts';
import { key, ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { printCodeGlobalRefs, printCodeRefs } from './codes.ts';

let kit: ScanKit;
let tpl: string;
let headers: Record<string, string>;
let app: ReturnType<typeof createApp>;
const json = { 'content-type': 'application/json' };
const env = () => kit.env as unknown as Record<string, string | undefined>;
const rootOf = (n: number) => btoa(String(n).repeat(32));

beforeAll(async () => {
  kit = await setupScanKit();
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

const call = (method: string, path: string) =>
  app.request(`${ORIGIN}/api/v1${path}`, { method, headers: { ...headers, ...json } }, kit.env);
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

    // Retire 6 while it is the print's version: a plain mint (no replace) reprints it under the new root.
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
    delete env().MAC_KEY_VERSION;
    const old = await mint(pass.id);
    expect(await versionOf(old.id)).toBe(1);
    addRoot(2);
    expect((await resolve(s, old.code)).kind).not.toBe('refused');
    env().PRINT_CODE_MIN_VERSION = '2';
    expect(await resolve(s, old.code)).toMatchObject({ kind: 'refused', card: null });
    // Reopening the retired print reprints it under the current version.
    const again = await mint(pass.id);
    expect(await versionOf(again.id)).toBe(2);
    expect((await resolve(s, again.code)).kind).not.toBe('refused');
    delete env().PRINT_CODE_MIN_VERSION;
    expect((await resolve(s, again.code)).kind).not.toBe('refused');
  });

  it('refuses an invalid floor as a config error', async () => {
    env().PRINT_CODE_MIN_VERSION = 'two';
    await expect(printCodeRefs(kit.env, 'org-1', 'live', 'ABC')).rejects.toMatchObject({
      code: 'MAC_ROOT_UNAVAILABLE',
    });
    delete env().PRINT_CODE_MIN_VERSION;
  });
});
