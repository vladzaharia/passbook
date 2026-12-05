import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { BundleSchema } from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { prepareRollingSeed } from '../passes/rolling-keys.ts';
import { seedBundlePrincipal } from './test-auth-fixtures.ts';

const ORIGIN = 'https://wallet.test';
const fake = fakeAuth(ORIGIN);
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fake.stores, clock: kit.clock });
});

const makePass = async (rolling: boolean) => {
  const pass = await createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Rolling Bundle' },
    source: 'manual',
    execution: { kind: 'system' },
    mode: 'live',
    actor: { type: 'system', id: null },
  });
  const row = await first<{ scan_code: string }>(
    kit.env.DB,
    'SELECT scan_code FROM passes WHERE id = ?',
    [pass.id],
  );
  const scanCode = row?.scan_code ?? '';
  await run(kit.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
    JSON.stringify({
      formatVersion: 1,
      organizationName: 'Cedar Gate',
      description: 'Admission',
      generic: { primaryFields: [] },
      barcodes: [{ format: 'PKBarcodeFormatQR', message: scanCode, messageEncoding: 'utf-8' }],
    }),
    pass.id,
  ]);
  if (rolling) {
    const plan = await prepareRollingSeed(
      jobCtxOf(kit),
      await loadKekRing(kit.env),
      kit.org.id,
      pass.id,
    );
    await run(
      kit.env.DB,
      `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
       SELECT ?, org_id, mode, ?, ?, ?, ?, ?, ?, 600, 1 FROM passes WHERE id = ?`,
      [
        pass.id,
        plan.envelope.kekVersion,
        plan.envelope.iv,
        plan.envelope.wrappedDek,
        plan.envelope.ciphertext,
        plan.keyVersion,
        plan.handleRef,
        pass.id,
      ],
    );
  }
  return { id: pass.id, scanCode };
};

describe('/b/ member views, rolling versus static', () => {
  it('a rolling member never shows its static code; a static one does', async () => {
    const rolling = await makePass(true);
    const fixed = await makePass(false);
    const headers = fake.admin({ mode: 'live' });
    await seedBundlePrincipal(kit, fake, headers);
    const created = await app.request(
      `${ORIGIN}/api/v1/bundles`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId: kit.org.id,
          name: 'Trip',
          passIds: [rolling.id, fixed.id],
        }),
      },
      kit.env,
    );
    const token = BundleSchema.parse(await created.json()).url?.split('/b/')[1] ?? '';
    const text = async (path: string) =>
      (await app.request(`${ORIGIN}${path}`, {}, kit.env)).text();
    const rollingPages = [
      await text(`/b/${token}`),
      await text(`/b/${token}/${rolling.id}`),
      await text(`/b/${token}/${rolling.id}/barcode`),
    ];
    for (const body of rollingPages) expect(body).not.toContain(rolling.scanCode);
    expect(rollingPages[2]).toContain('Needs a connection');
    expect(await text(`/b/${token}/${fixed.id}/barcode`)).toContain('data-format="qrcode"');
  });
});
