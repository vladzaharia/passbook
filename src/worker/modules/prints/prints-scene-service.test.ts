import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { pdfKit } from './pdf-test-fixtures.ts';
import { NAME } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const setZone = async (kit: Awaited<ReturnType<typeof pdfKit>>['kit'], zone: string) => {
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', ?, 'test', 1)",
    [`org:${kit.org.id}`, JSON.stringify(zone)],
  );
  clearSettingsCache(kit.env.DB);
};

const objects = async (kit: Awaited<ReturnType<typeof pdfKit>>['kit'], prefix: string) =>
  (await kit.env.BUCKET.list({ prefix, include: ['customMetadata'] })).objects;

describe('spec design cache', () => {
  it('draws again when the org zone or the design changes, and a void clears the scene keys', async () => {
    const { kit, api, printPass, mint, staffPdf } = await pdfKit();
    const pass = await printPass({ schema: 1, size: 'cr80', barcode: 'qr', design: NAME });
    const print = await mint(pass.id);
    const prefix = `prints/${kit.org.id}/${pass.id}/${print.id}/`;
    expect((await staffPdf(pass.id)).status).toBe(200);
    const [first] = await objects(kit, prefix);
    const print1 = first?.customMetadata?.fingerprint;
    expect(print1).toBeTruthy();

    await setZone(kit, 'Europe/Berlin');
    expect((await staffPdf(pass.id)).status).toBe(200);
    const [second] = await objects(kit, prefix);
    expect(second?.key).toBe(first?.key);
    expect(second?.customMetadata?.fingerprint).not.toBe(print1);

    const design = PRINT_DESIGNS[0];
    if (!design) throw new Error('no design');
    (PRINT_DESIGNS as unknown[])[0] = { ...design, name: 'Changed' };
    try {
      expect((await staffPdf(pass.id)).status).toBe(200);
      const keys = (await objects(kit, prefix)).map((o) => o.key);
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(2);
    } finally {
      (PRINT_DESIGNS as unknown[])[0] = design;
    }

    expect((await api('POST', `/passes/${pass.id}/prints/${print.id}/void`)).status).toBe(200);
    expect(await objects(kit, prefix)).toEqual([]);
  });

  it('does not keep a spec-keyed copy when the engine fails', async () => {
    const { kit, printPass, mint } = await pdfKit();
    const pass = await printPass({
      schema: 1,
      size: 'cr80',
      barcode: 'qr',
      design: NAME,
      faces: 'front',
    });
    const print = await mint(pass.id);
    const res = await kit.api(`/passes/${pass.id}/print/pdf?face=back`, {
      headers: kit.auth.admin(),
    });
    expect(res.status).toBe(200);
    const listed = await objects(kit, `prints/${kit.org.id}/${pass.id}/${print.id}/`);
    expect(listed.filter((o) => /fixture-signature/.test(o.key))).toEqual([]);
  });
});
