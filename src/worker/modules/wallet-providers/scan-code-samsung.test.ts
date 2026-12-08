import { beforeAll, describe, expect, it } from 'vitest';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { codeToolsOf } from '../passes/scan-code-test-fixtures.ts';
import { setupSamsungCallbacks } from './callbacks-test-fixtures.ts';
import { testEnv } from './google-runtime-test-fixtures.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { decryptCard } from './samsung-card-test-fixtures.ts';
import { codeSource } from './scan-code-wallet-test-fixtures.ts';

beforeAll(() => {
  setWalletProvidersEnabledForTest(true);
});

async function samsung() {
  const source = await codeSource((await testEnv()).DB);
  return setupSamsungCallbacks({ source: { ...source, barcode: 'none' } as never });
}

describe('Samsung card data', () => {
  it('is built from the opened pass: the code goes out and the placeholder never does', async () => {
    const t = await samsung();
    const code = await codeToolsOf(t.kit).realCode(t.pass.id);
    const response = await t.call({ token: await t.token() });
    expect(response.status).toBe(200);
    const { cdata } = (await response.json()) as { cdata: string };
    const card = JSON.stringify(
      await decryptCard(cdata, t.samsung.partnerCertificatePem, t.samsung.partnerPrivateKeyPem),
    );
    expect(card).toContain(code);
    expect(card).not.toContain(SCAN_CODE_SENTINEL);
  });
});

describe('Samsung card data without the sealed code', () => {
  it('answers unavailable and sends no card', async () => {
    const t = await samsung();
    await codeToolsOf(t.kit).setColumn(t.pass.id, null);
    const response = await t.call({ token: await t.token() });
    const body = await response.text();
    expect(response.status).toBe(503);
    expect(body).not.toContain('cdata');
    expect(body).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('answers unavailable when the seal row is gone and the column holds the digest', async () => {
    const t = await samsung();
    await codeToolsOf(t.kit).dropSeal(t.pass.id);
    const response = await t.call({ token: await t.token() });
    const body = await response.text();
    expect(response.status).toBe(503);
    expect(body).not.toContain('cdata');
    expect(body).not.toContain(SCAN_CODE_SENTINEL);
  });
});
