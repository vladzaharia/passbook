import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { DevicePassResponseSchema } from '../../../shared/contracts/device-passes.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { AT_REST_STATES } from '../passes/scan-code-test-fixtures.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { type DevicePassKit, devicePassKit } from './device-pass-test-fixtures.ts';

let t: DevicePassKit;
beforeAll(async () => {
  t = await devicePassKit();
});
afterAll(() => t.unstub());
afterEach(() => setAtRest());

async function built(passId: string, headers: Record<string, string>) {
  const res = await t.api('POST', '/developer/device-passes', headers, { passId });
  expect(res.status, await res.clone().text()).toBe(201);
  const dp = DevicePassResponseSchema.parse(await res.json()).devicePass;
  const got = await t.raw(new URL(dp.code?.url ?? '').pathname);
  expect(got.status).toBe(200);
  return t.passJsonOf(new Uint8Array(await got.arrayBuffer()));
}

const messages = (json: { barcode?: { message: string }; barcodes?: { message: string }[] }) => [
  ...(json.barcode ? [json.barcode.message] : []),
  ...(json.barcodes ?? []).map((b) => b.message),
];

describe.each(AT_REST_STATES)('the device pass file, $name', ({ column, redact }) => {
  it('carries the real code in its barcodes and never the placeholder', async () => {
    setAtRest({ column, redact });
    const d = await t.developer();
    const stored = await first<{ pass_json: string }>(
      t.kit.env.DB,
      'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
      [d.passId],
    );
    expect((stored?.pass_json ?? '').includes(SCAN_CODE_SENTINEL)).toBe(redact);
    const ctx = createServiceContext(t.kit.env, { clock: t.kit.clock });
    const pass = await getPass(t.kit.env.DB, d.passId);
    if (!pass) throw new Error('Missing pass');
    const code = await scanCodeOf(ctx, pass);
    const json = await built(d.passId, d.browser);
    expect(messages(json)).toContain(code);
    expect(JSON.stringify(json)).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('is not built while the sealed code is missing', async () => {
    if (!(column && redact)) return;
    setAtRest({ column, redact });
    const d = await t.developer();
    const created = await t.api('POST', '/developer/device-passes', d.browser, {
      passId: d.passId,
    });
    expect(created.status).toBe(201);
    const dp = DevicePassResponseSchema.parse(await created.json()).devicePass;
    await run(t.kit.env.DB, 'DROP TRIGGER IF EXISTS pass_credential_transfer_required');
    await run(t.kit.env.DB, 'UPDATE passes SET scan_code = NULL WHERE id = ?', [d.passId]);
    const got = await t.raw(new URL(dp.code?.url ?? '').pathname);
    expect(got.status).toBe(503);
    expect(await got.text()).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('is not built when the seal row is gone and the column holds the digest', async () => {
    if (!(column && redact)) return;
    setAtRest({ column, redact });
    const d = await t.developer();
    const created = await t.api('POST', '/developer/device-passes', d.browser, {
      passId: d.passId,
    });
    expect(created.status).toBe(201);
    const dp = DevicePassResponseSchema.parse(await created.json()).devicePass;
    await run(t.kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [d.passId]);
    const got = await t.raw(new URL(dp.code?.url ?? '').pathname);
    expect(got.status).toBe(503);
    expect(await got.text()).not.toContain(SCAN_CODE_SENTINEL);
  });
});
