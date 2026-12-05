// BL15 T2: rolling replaces the static Google barcode, in both directions, through the real REST client.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMockWallets } from '../../../../test/mock-wallets/index.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import type { GoogleValidatedAccount } from './google-credentials.ts';
import { GOOGLE_WALLET_SCOPE, validateGoogleAccount } from './google-credentials.ts';
import { googleObjectIds } from './google-ids.ts';
import { getGoogleAccessToken } from './google-oauth.ts';
import {
  clearGoogleRestMemo,
  GOOGLE_RESOURCES,
  type GoogleWalletRestContext,
} from './google-rest.ts';
import {
  clearGoogleClassMemo,
  upsertGoogleClass,
  upsertGoogleObject,
} from './google-rest-typed.ts';
import { mockProviderInput } from './mock-endpoint.ts';
import { googleRollingWrite } from './rolling-google.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';

const env = {
  WALLET_MOCK_PROVIDERS_URL: 'http://localhost:5175',
  PUBLIC_BASE_URL: 'http://localhost:5173',
};
const secret = new Uint8Array(32).fill(7);
const ISSUER = '3388000000022334455';
const scope = {
  tenantId: 'tenant',
  releaseId: 'release',
  passId: 'pass',
  mode: 'test' as const,
  credentialGeneration: 1,
  channelEpoch: 1,
};
const text = (value: string) => ({ defaultValue: { language: 'en', value } });
const base = {
  genericType: 'GENERIC_OTHER',
  state: 'ACTIVE',
  cardTitle: text('Club'),
  header: text('Member'),
};
const staticCode = { type: 'QR_CODE', renderEncoding: 'UTF_8', value: 'PSAMPLE' };

let account: GoogleValidatedAccount;
let mock: ReturnType<typeof createMockWallets>;

beforeAll(async () => {
  await setupActionFixture();
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer,
  );
  const b64 = btoa(String.fromCharCode(...der))
    .match(/.{1,64}/g)
    ?.join('\n');
  account = await validateGoogleAccount({
    issuerId: ISSUER,
    serviceAccountEmail: 'svc@example.iam.gserviceaccount.com',
    privateKeyPem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`,
    scopes: [GOOGLE_WALLET_SCOPE],
  });
});

beforeEach(() => {
  mock = createMockWallets();
  clearGoogleRestMemo();
  clearGoogleClassMemo();
});

const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const { redirect: _redirect, ...rest } = init ?? {};
  return mock.handle(new Request(mockProviderInput(env, input), rest));
}) as typeof fetch;

async function rest(): Promise<GoogleWalletRestContext> {
  const token = await getGoogleAccessToken(account, { issuedAt: 1_700_000_000, fetcher });
  return { account, objectIdHmacKey: secret, accessToken: token.accessToken, fetcher };
}

async function stored() {
  const { classId, objectId } = await googleObjectIds(ISSUER, secret, {
    ...scope,
    type: 'generic',
  });
  return {
    classId,
    held: () =>
      mock.google[GOOGLE_RESOURCES.generic.object].get(objectId) as Record<string, unknown>,
  };
}

async function rolling() {
  const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
  const w = await googleRollingWrite(
    kit.ctx,
    { orgId: pass.orgId, mode: pass.mode, passId: pass.id, instanceId: 'none' },
    { ...base, barcode: staticCode } as never,
  );
  return w;
}

describe('google rolling emit', () => {
  it('drops the static barcode from the projection and asks for a replacing write', async () => {
    const w = await rolling();
    expect(w.rolling).toBe(true);
    expect(w.replaceCodes).toBe(true);
    expect(w.projection).not.toHaveProperty('barcode');
    expect(w.projection).toHaveProperty('rotatingBarcode');
  });

  it('first write creates the object with a rotating barcode and no static one', async () => {
    const ctx = await rest();
    const w = await rolling();
    await upsertGoogleClass(
      ctx,
      'generic',
      { tenantId: scope.tenantId, releaseId: scope.releaseId },
      { multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES' } as never,
    );
    expect(
      await upsertGoogleObject(ctx, 'generic', { ...scope, type: 'generic' }, w.projection, true),
    ).toBe('created');
    const { held } = await stored();
    expect(held()).toHaveProperty('rotatingBarcode');
    expect(held()).not.toHaveProperty('barcode');
  });

  it('a static object turned rolling is replaced, and turned back, clears the rotating code', async () => {
    const ctx = await rest();
    const objScope = { ...scope, type: 'generic' as const };
    await upsertGoogleClass(
      ctx,
      'generic',
      { tenantId: scope.tenantId, releaseId: scope.releaseId },
      { multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES' } as never,
    );
    await upsertGoogleObject(ctx, 'generic', objScope, { ...base, barcode: staticCode } as never);
    const { held } = await stored();
    expect(held()).toHaveProperty('barcode');

    const w = await rolling();
    expect(await upsertGoogleObject(ctx, 'generic', objScope, w.projection, true)).toBe('updated');
    expect(held()).toHaveProperty('rotatingBarcode');
    expect(held()).not.toHaveProperty('barcode');

    await upsertGoogleObject(
      ctx,
      'generic',
      objScope,
      { ...base, barcode: staticCode } as never,
      true,
    );
    expect(held()).toHaveProperty('barcode');
    expect(held()).not.toHaveProperty('rotatingBarcode');
  });

  it('carries the human number only as alternateText and LiveCode as the first module', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const w = await googleRollingWrite(
      kit.ctx,
      { orgId: pass.orgId, mode: pass.mode, passId: pass.id, instanceId: 'none' },
      {
        ...base,
        barcode: { ...staticCode, alternateText: 'E-1042' },
        textModulesData: [{ id: 'f0', body: 'x' }],
      } as never,
    );
    expect(w.projection.rotatingBarcode).toMatchObject({ alternateText: 'E-1042' });
    expect((w.projection.textModulesData as { id: string }[])[0]?.id).toBe('live-code');
  });

  it('a pass with no sealed row ships without the LiveCode module', async () => {
    const pass = await kit.scanPass(tpl);
    const w = await googleRollingWrite(
      kit.ctx,
      { orgId: 'o', mode: 'live', passId: pass.id, instanceId: 'none' },
      {
        ...base,
        barcode: staticCode,
        textModulesData: [
          { id: 'live-code', header: 'LiveCode', body: 'x' },
          { id: 'f0', body: 'y' },
        ],
      } as never,
    );
    expect(w.rolling).toBe(false);
    expect((w.projection.textModulesData as { id: string }[]).map((m) => m.id)).toEqual(['f0']);
  });

  it('a pass that does not roll writes unchanged and does not ask for a replace', async () => {
    const pass = await kit.scanPass(tpl);
    const w = await googleRollingWrite(
      kit.ctx,
      { orgId: 'o', mode: 'live', passId: pass.id, instanceId: 'none' },
      { ...base, barcode: staticCode } as never,
    );
    expect(w).toMatchObject({ rolling: false, replaceCodes: false });
    expect(w.projection).toHaveProperty('barcode');
  });
});
