import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installKeysetTestEnv } from '../../../../test/helpers/credential-keyset.ts';
import { all } from '../../platform/db.ts';
import { spansOfPass } from '../usage/repo-spans.ts';
import { setupSamsungCallbacks } from '../wallet-providers/callbacks-test-fixtures.ts';
import { clearGoogleCallbackKeyCache } from '../wallet-providers/google-callback-crypto.ts';
import { callbackApp, fixtureOn } from '../wallet-providers/google-callback-test-fixtures.ts';
import {
  type CallbackSigningKeys,
  callbackKeyset,
  makeCallbackSigningKeys,
  signedGoogleEvent,
} from '../wallet-providers/google-callback-test-kit.ts';
import { setWalletProvidersEnabledForTest } from '../wallet-providers/provider-policy.ts';

// Google and Samsung report a save through their own callbacks, which record `wallet.saved` with no device.
let keys: CallbackSigningKeys;
const testEnv = installKeysetTestEnv();
beforeAll(async () => {
  vi.setConfig({ testTimeout: 60_000 });
  setWalletProvidersEnabledForTest(true);
  keys = await makeCallbackSigningKeys();
});
beforeEach(() => clearGoogleCallbackKeyCache());
afterEach(() => vi.unstubAllGlobals());

interface Saved {
  db: D1Database;
  orgId: string;
  passId: string;
  at: number;
}

const savedEvents = (s: Saved) =>
  all<{ device: string | null; data: string }>(
    s.db,
    "SELECT device, data FROM pass_events WHERE pass_id = ? AND kind = 'wallet.saved'",
    [s.passId],
  );

async function saveViaGoogle(): Promise<Saved> {
  const f = await fixtureOn((await testEnv()).DB);
  const { kit } = f.f;
  vi.stubGlobal('fetch', async () =>
    Response.json(await callbackKeyset(keys.root, kit.clock.now() + 60_000)),
  );
  const body = await signedGoogleEvent(
    keys,
    f.f.google.issuerId,
    {
      classId: f.classId,
      objectId: f.objectId,
      nonce: 'saved-nonce',
      eventType: 'save',
      expTimeMillis: String(kit.clock.now() + 60_000),
    },
    { keyExpiration: kit.clock.now() + 60_000 },
  );
  const at = kit.clock.now();
  const res = await callbackApp(f.f).request(f.callbackUrl, { method: 'POST', body }, kit.env);
  expect(res.status).toBe(204);
  return { db: kit.env.DB, orgId: f.f.pass.orgId, passId: f.f.pass.id, at };
}

async function saveViaSamsung(): Promise<Saved> {
  const t = await setupSamsungCallbacks();
  const token = await t.token({ method: 'POST' });
  const at = t.kit.clock.now();
  const res = await t.call({
    method: 'POST',
    token,
    query: '?cc2=us&event=ADDED',
    body: '{}',
  });
  expect(res.status).toBe(200);
  return { db: t.kit.env.DB, orgId: t.pass.orgId, passId: t.pass.id, at };
}

describe.each([
  ['google', saveViaGoogle],
  ['samsung', saveViaSamsung],
] as const)('wallet.saved from the %s callback', (provider, save) => {
  it('records one event with no device', async () => {
    const s = await save();
    const rows = await savedEvents(s);
    expect(rows.map((r) => r.device)).toEqual([null]);
    expect(JSON.parse(rows[0]?.data ?? '{}')).toEqual({ provider });
  });

  it('opens a live span on the provider', async () => {
    const s = await save();
    expect(await spansOfPass(s.db, s.orgId, s.passId)).toMatchObject([
      { platform: provider, liveTo: null },
    ]);
  });

  it('adds no Apple device registration', async () => {
    const s = await save();
    expect(await all(s.db, 'SELECT 1 FROM registrations WHERE pass_id = ?', [s.passId])).toEqual(
      [],
    );
  });
});
