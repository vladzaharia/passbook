import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { run } from '../../platform/db.ts';
import { holderLiveCode } from './holder-code.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf, setupCodeKit } from './scan-code-test-fixtures.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit());
  tools = codeToolsOf(kit);
});
afterEach(() => setAtRest());

describe.each(AT_REST_STATES)('the live code format, $name', ({ column, redact }) => {
  it('draws a PDF417 pass as PDF417 and not as the QR fallback', async () => {
    setAtRest({ column, redact });
    const { id } = await make();
    expect((await tools.storedJson(id)).includes(SCAN_CODE_SENTINEL)).toBe(redact);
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
