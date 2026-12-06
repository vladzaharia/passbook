import { afterEach, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { run } from '../../platform/db.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf } from '../passes/scan-code-test-fixtures.ts';
import {
  mock,
  publishRelease,
  restore,
  routeFetchToMock,
  testEnv,
  tokenOf,
} from './google-runtime-test-fixtures.ts';
import { issueWalletOffer } from './offers.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { codeSource } from './scan-code-wallet-test-fixtures.ts';

afterEach(() => {
  setAtRest();
  for (const undo of restore.splice(0)) undo();
});

async function googleFixture(state: (typeof AT_REST_STATES)[number]) {
  routeFetchToMock();
  const source = await codeSource(
    () => setAtRest({ column: state.column, redact: state.redact }),
    (await testEnv()).DB,
  );
  const f = await setupWalletOfferKit({
    google: 'configured',
    samsung: 'absent',
    source: { ...source, barcode: 'none' } as never,
  });
  await publishRelease(f, 0);
  restore.push(setWalletProvidersEnabledForTest(true));
  for (const name of [
    'wallet_provider_generation_insert_guard',
    'wallet_provider_generation_binding_guard',
    'wallet_provider_generation_offer_insert',
    'wallet_provider_generation_offer_consume',
  ])
    await run(f.kit.env.DB, `DROP TRIGGER IF EXISTS ${name}`);
  return f;
}

describe.each(AT_REST_STATES)('Google wallet object, $name', (state) => {
  it('is built from the opened pass: the code goes out and the placeholder never does', async () => {
    const f = await googleFixture(state);
    const code = await codeToolsOf(f.kit).realCode(f.pass.id);
    await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google');
    const sent = JSON.stringify(mock.requests.map((r) => r.body ?? null));
    expect(sent).toContain(code);
    expect(sent).not.toContain(SCAN_CODE_SENTINEL);
  });
});

describe('Google wallet object without the sealed code', () => {
  it('sends no object request and answers unavailable', async () => {
    const f = await googleFixture({ name: 'both on', column: true, redact: true });
    const token = await tokenOf(f);
    await codeToolsOf(f.kit).setColumn(f.pass.id, null);
    mock.reset();
    await expect(issueWalletOffer(f.kit.ctx, token, 'google')).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
    });
    expect(mock.requests.filter((r) => /object/i.test(r.path))).toHaveLength(0);
    expect(JSON.stringify(mock.requests)).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('sends no object request when the seal row is gone and the column holds the digest', async () => {
    const f = await googleFixture({ name: 'both on', column: true, redact: true });
    const token = await tokenOf(f);
    await codeToolsOf(f.kit).dropSeal(f.pass.id);
    mock.reset();
    await expect(issueWalletOffer(f.kit.ctx, token, 'google')).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
    });
    expect(mock.requests.filter((r) => /object/i.test(r.path))).toHaveLength(0);
    expect(JSON.stringify(mock.requests)).not.toContain(SCAN_CODE_SENTINEL);
  });
});
