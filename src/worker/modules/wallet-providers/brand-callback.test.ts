// MI1-8c: a Google callback reaches brand and org objects through the route, each under its own issuer's account.
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { denyAllStores } from '../../platform/auth.ts';
import { type AppBindings, requestContext } from '../../platform/context.ts';
import { first } from '../../platform/db.ts';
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
}, 60_000);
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

/** A signed `save` for the object, posted to the callback URL of `accountId`. */
async function post(issued: Issued, accountId: string, nonce: string, issuerId?: string) {
  vi.stubGlobal('fetch', async () =>
    Response.json(await callbackKeyset(keys.root, w.f.kit.clock.now() + 60_000)),
  );
  const body = await signedGoogleEvent(
    keys,
    issuerId ?? issued.verification.issuerId,
    {
      classId: issued.seeded.classId,
      objectId: issued.seeded.objectId,
      nonce,
      eventType: 'save',
      expTimeMillis: String(w.f.kit.clock.now() + 60_000),
    },
    { keyExpiration: w.f.kit.clock.now() + 60_000 },
  );
  return app().request(
    googleCallbackUrl(w.f.kit.ctx, accountId),
    { method: 'POST', headers: { 'content-type': 'application/json' }, body },
    w.f.kit.env,
  );
}

const receipts = async (instanceId: string) =>
  (
    await first<{ n: number }>(
      env.DB,
      'SELECT COUNT(*) AS n FROM wallet_google_callback_receipts WHERE instance_id = ?',
      [instanceId],
    )
  )?.n;

describe('Google callbacks for brand and org objects', () => {
  it('records a brand object through its brand account', async () => {
    const brand = await w.addBrand('cb-brand');
    const issued = await w.issue('cb-brand', brand);
    const response = await post(issued, brand.id, 'nonce-brand');
    expect(response.status).toBe(204);
    expect(await receipts(issued.seeded.instanceId)).toBe(1);
  });

  it('records an org object through the org account', async () => {
    const issued = await w.issue(null, w.orgAccount);
    const response = await post(issued, w.orgAccount.id, 'nonce-org');
    expect(response.status).toBe(204);
    expect(await receipts(issued.seeded.instanceId)).toBe(1);
  });

  it("refuses a brand object posted to the org account's callback", async () => {
    const brand = await w.addBrand('cb-cross');
    const issued = await w.issue('cb-cross', brand);
    const response = await post(issued, w.orgAccount.id, 'nonce-cross');
    expect(response.status).not.toBe(204);
    expect(await receipts(issued.seeded.instanceId)).toBe(0);
  });
});
