// MI1-8c: a Google callback that is for the wrong org, an unknown or revoked account, or a replay or stale message is
// refused with GOOGLE_CALLBACK_INVALID and changes nothing.
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtures, makeOrg } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { type AppBindings, requestContext } from '../../platform/context.ts';
import { all, first, run } from '../../platform/db.ts';
import { handleError } from '../../platform/error-handler.ts';
import { brandWorld } from './brand-world-test-fixtures.ts';
import { googleCallbackUrl } from './google-callback-binding.ts';
import { clearGoogleCallbackKeyCache } from './google-callback-crypto.ts';
import {
  type CallbackSigningKeys,
  callbackKeyset,
  makeCallbackSigningKeys,
  signedGoogleEvent,
} from './google-callback-test-kit.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { googleCallbackRoutes } from './routes-google-callbacks.ts';

let undo: () => void;
let keys: CallbackSigningKeys;
let w: Awaited<ReturnType<typeof brandWorld>>;
beforeAll(async () => {
  undo = setWalletProvidersEnabledForTest(true);
  keys = await makeCallbackSigningKeys();
  w = await brandWorld();
}, 120_000);
afterAll(() => {
  undo();
  setManagedDeps();
});
beforeEach(() => clearGoogleCallbackKeyCache());
afterEach(() => vi.unstubAllGlobals());

const app = () => {
  const a = new Hono<AppBindings>();
  a.use('*', requestContext({ stores: denyAllStores, clock: w.f.kit.clock }));
  a.onError(handleError);
  a.route('/wallet/v1/google', googleCallbackRoutes);
  return a;
};

type Issued = Awaited<ReturnType<typeof w.issue>>;

interface PostOptions {
  issuerId?: string;
  eventType?: string;
  expiresIn?: number;
}

/** A signed event for the object, posted to the callback URL of `accountId`. */
async function post(issued: Issued, accountId: string, nonce: string, options: PostOptions = {}) {
  const now = w.f.kit.clock.now();
  vi.stubGlobal('fetch', async () => Response.json(await callbackKeyset(keys.root, now + 60_000)));
  const body = await signedGoogleEvent(
    keys,
    options.issuerId ?? issued.verification.issuerId,
    {
      classId: issued.seeded.classId,
      objectId: issued.seeded.objectId,
      nonce,
      eventType: options.eventType ?? 'save',
      expTimeMillis: String(now + (options.expiresIn ?? 60_000)),
    },
    { keyExpiration: now + 60_000 },
  );
  return app().request(
    googleCallbackUrl(w.f.kit.ctx, accountId),
    { method: 'POST', headers: { 'content-type': 'application/json' }, body },
    w.f.kit.env,
  );
}

const tables = ['wallet_google_callback_receipts', 'wallet_google_callback_replays'] as const;
const counts = async () =>
  Promise.all(
    tables.map(
      async (t) => (await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM ${t}`))?.n ?? -1,
    ),
  );

async function expectInvalid(response: Response) {
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ code: 'GOOGLE_CALLBACK_INVALID' });
}

describe('refused Google callbacks for brand objects', () => {
  it("refuses a brand object posted to another org's account and stores nothing", async () => {
    const brand = await w.addBrand('neg-org');
    const issued = await w.issue('neg-org', brand);
    // A copy of the org's account under another org: same issuer and keys, so only the org scope can refuse it.
    const otherOrg = (await makeOrg(fixtures(w.f.kit.env))).id;
    const cols = (
      await all<{ name: string }>(
        env.DB,
        "SELECT name FROM pragma_table_info('wallet_provider_accounts')",
      )
    ).map((c) => c.name);
    const pick = (c: string) => (c === 'id' ? "'foreign-acct'" : c === 'org_id' ? '?' : c);
    await withoutTrigger(env.DB, 'wallet_enrolments_insert', () =>
      run(
        env.DB,
        `INSERT INTO wallet_provider_accounts (${cols.join(', ')})
         SELECT ${cols.map(pick).join(', ')} FROM wallet_provider_accounts WHERE id = ?`,
        [otherOrg, w.orgAccount.id],
      ),
    );
    const before = await counts();
    // The copied credential is sealed for the first org, so the other org's account cannot open it: fail closed.
    const response = await post(issued, 'foreign-acct', 'n-org');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'GOOGLE_CALLBACK_UNAVAILABLE' });
    expect(await counts()).toEqual(before);
  });

  it('refuses a callback for an account id that does not exist', async () => {
    const brand = await w.addBrand('neg-unknown');
    const issued = await w.issue('neg-unknown', brand);
    const before = await counts();
    await expectInvalid(await post(issued, 'no-such-account', 'n-unknown'));
    expect(await counts()).toEqual(before);
  });

  it('refuses a callback for a revoked brand account and leaves the account row as it was', async () => {
    const brand = await w.addBrand('neg-revoked');
    const issued = await w.issue('neg-revoked', brand);
    const revoke = () =>
      run(env.DB, 'UPDATE wallet_provider_accounts SET revoked_at = 1 WHERE id = ?', [brand.id]);
    await withoutTrigger(env.DB, 'wallet_enrolments_revoke_in_use', () =>
      withoutTrigger(env.DB, 'wallet_enrolments_revoke_off', () =>
        withoutTrigger(env.DB, 'wallet_enrolments_revoke_event', revoke),
      ),
    );
    const before = await counts();
    await expectInvalid(await post(issued, brand.id, 'n-revoked'));
    expect(await counts()).toEqual(before);
    expect(
      await first(env.DB, 'SELECT revoked_at FROM wallet_provider_accounts WHERE id = ?', [
        brand.id,
      ]),
    ).toEqual({ revoked_at: 1 });
  });

  it('refuses a stale callback whose message already expired', async () => {
    const brand = await w.addBrand('neg-stale');
    const issued = await w.issue('neg-stale', brand);
    const before = await counts();
    await expectInvalid(await post(issued, brand.id, 'n-stale', { expiresIn: -1 }));
    expect(await counts()).toEqual(before);
  });

  it('refuses a reused nonce for another event and keeps the one stored receipt', async () => {
    const brand = await w.addBrand('neg-replay');
    const issued = await w.issue('neg-replay', brand);
    expect((await post(issued, brand.id, 'n-replay')).status).toBe(204);
    const before = await counts();
    await expectInvalid(await post(issued, brand.id, 'n-replay', { eventType: 'del' }));
    expect(await counts()).toEqual(before);
  });

  it("refuses brand A's object posted to brand B's callback and stores nothing", async () => {
    const a = await w.addBrand('neg-a');
    const b = await w.addBrand('neg-b');
    const issued = await w.issue('neg-a', a);
    const before = await counts();
    await expectInvalid(await post(issued, b.id, 'n-a-to-b'));
    expect(await counts()).toEqual(before);
  });

  it("refuses the org's object posted to a brand callback and stores nothing", async () => {
    const brand = await w.addBrand('neg-org-obj');
    const issued = await w.issue(null, w.orgAccount);
    const before = await counts();
    await expectInvalid(await post(issued, brand.id, 'n-org-to-brand'));
    expect(await counts()).toEqual(before);
  });

  it('still records a callback for a held brand account, as for the org: only a revoked account is refused', async () => {
    const brand = await w.addBrand('neg-held');
    const issued = await w.issue('neg-held', brand);
    const hold = (value: number | null) =>
      withoutTrigger(env.DB, 'wallet_enrolments_step', () =>
        run(env.DB, 'UPDATE wallet_provider_accounts SET platform_hold_at = ? WHERE id = ?', [
          value,
          brand.id,
        ]),
      );
    await hold(1);
    try {
      const before = await counts();
      expect((await post(issued, brand.id, 'n-held')).status).toBe(204);
      expect(await counts()).not.toEqual(before);
    } finally {
      await hold(null);
    }
  });
});
