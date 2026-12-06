import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';
import { startRolling } from '../passes/rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf, setupCodeKit } from '../passes/scan-code-test-fixtures.ts';
import { passDetails } from './email-detail.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit({ inField: true }));
  tools = codeToolsOf(kit);
});
afterEach(() => setAtRest());

describe.each(AT_REST_STATES)('the bundle mail details, $name', ({ column, redact }) => {
  const made = async () => {
    setAtRest({ column, redact });
    const { id } = await make();
    return { id, code: await tools.realCode(id) };
  };

  it('names a pass without the placeholder', async () => {
    const { id } = await made();
    const out = JSON.stringify(await passDetails(kit.ctx, [await tools.passOf(id)]));
    expect(out).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('keeps the static code and the placeholder out of a rolling pass', async () => {
    const { id, code } = await made();
    const pass = await tools.passOf(id);
    await startRolling(kit, pass);
    const out = JSON.stringify(await passDetails(kit.ctx, [await tools.passOf(id)]));
    expect(out).not.toContain(code);
    expect(out).not.toContain(SCAN_CODE_SENTINEL);
  });
});

describe('a mismatched seal', () => {
  it('answers SCAN_CODE_SEAL_MISSING for a rolling pass, never the placeholder', async () => {
    setAtRest({ column: true, redact: true });
    const { id } = await make();
    await startRolling(kit, await tools.passOf(id));
    const pass = await tools.passOf(id);
    await expect(
      passDetails(kit.ctx, [{ ...pass, scanCode: 'sha256:other' }]),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING', status: 503 });
  });
});
