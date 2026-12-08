import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { holderLiveCode } from './holder-code.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { codeToolsOf, setupCodeKit } from './scan-code-test-fixtures.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit());
  tools = codeToolsOf(kit);
});

describe('the live code format', () => {
  it('draws a PDF417 pass as PDF417 and not as the QR fallback', async () => {
    const { id } = await make();
    expect((await tools.storedJson(id)).includes(SCAN_CODE_SENTINEL)).toBe(true);
    await startRolling(kit, await tools.passOf(id));
    const setFormat = (format: string) =>
      run(
        kit.env.DB,
        "UPDATE pass_versions SET pass_json = REPLACE(pass_json, 'PKBarcodeFormatQR', ?) WHERE pass_id = ?",
        [format, id],
      );
    const draw = async () =>
      (await holderLiveCode(kit.ctx, await tools.passOf(id), { withholdLinked: false })).svg;
    const qr = await draw();
    await setFormat('PKBarcodeFormatPDF417');
    const pdf = await draw();
    expect(pdf).not.toEqual(qr);
    expect(pdf).not.toContain(SCAN_CODE_SENTINEL);
  });
});
