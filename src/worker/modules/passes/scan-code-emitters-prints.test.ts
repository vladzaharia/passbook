import { unzipSync } from 'fflate';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { paperTicket } from '../prints/paper.ts';
import { doorSecrets } from '../prints/pdf-spec-secrets.ts';
import { presentationForPass } from '../public/presentation.ts';
import { pageModel } from '../public/service.ts';
import { getPassDetail } from './detail.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { mintRolling } from './rolling-emit.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf, setupCodeKit } from './scan-code-test-fixtures.ts';
import { currentPassBytes } from './timed-variant.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
let plain: Awaited<ReturnType<typeof setupCodeKit>>;
let plainTools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit({ inField: true }));
  tools = codeToolsOf(kit);
  plain = await setupCodeKit();
  plainTools = codeToolsOf(plain.kit);
});
afterEach(() => setAtRest());

const text = (v: unknown) => JSON.stringify(v);
const zipText = (bytes: Uint8Array): string =>
  Object.values(unzipSync(bytes))
    .map((b) => new TextDecoder().decode(b))
    .join('\n');

describe.each(AT_REST_STATES)('prints, $name', ({ column, redact }) => {
  it('deny the revealed code, and the ticket carries neither it nor the placeholder', async () => {
    setAtRest({ column, redact });
    const { id } = await make();
    const code = await tools.realCode(id);
    const pass = await tools.passOf(id);
    const secrets = await doorSecrets(kit.ctx, pass);
    expect(secrets.scanCode).toBe(code);
    expect(secrets.barcodeMessages).toContain(code);
    expect(text(secrets)).not.toContain(SCAN_CODE_SENTINEL);
    for (const audience of ['holder', 'staff'] as const) {
      const ticket = text((await paperTicket(kit.ctx, pass, audience))?.content);
      expect(ticket).toContain('Alex Morgan');
      expect(ticket).not.toContain(code);
      expect(ticket).not.toContain(SCAN_CODE_SENTINEL);
    }
  });
});

describe.each(AT_REST_STATES)('the Apple package, $name', ({ column, redact }) => {
  it('carries the rolling code and the static code nowhere', async () => {
    setAtRest({ column, redact });
    const { id } = await plain.make();
    const pass = await plainTools.passOf(id);
    const code = await plainTools.realCode(id);
    await startRolling(plain.kit, pass);
    const minted = await mintRolling(plain.kit.ctx, pass, 'A');
    const bytes = await currentPassBytes(plain.kit.ctx, pass);
    if (!bytes) throw new Error('No package');
    const out = zipText(bytes);
    expect(out).toContain(minted?.value);
    expect(out).not.toContain(code);
    expect(out).not.toContain(SCAN_CODE_SENTINEL);
  });
});

describe('a seal that does not match the column', () => {
  it('stops every emitter with 503 SCAN_CODE_SEAL_MISSING and emits nothing', async () => {
    setAtRest({ column: true, redact: true });
    const { id } = await make();
    const pass = await tools.passOf(id);
    await startRolling(kit, pass);
    await tools.setColumn(id, 'a'.repeat(64));
    const bad = await tools.passOf(id);
    const missing = { code: 'SCAN_CODE_SEAL_MISSING', status: 503 };
    await expect(getPassDetail(kit.ctx, id, null)).rejects.toMatchObject(missing);
    await expect(presentationForPass(kit.ctx, bad)).rejects.toMatchObject(missing);
    await expect(pageModel(kit.ctx, bad)).rejects.toMatchObject(missing);
    await expect(paperTicket(kit.ctx, bad, 'staff')).rejects.toMatchObject(missing);
    await expect(doorSecrets(kit.ctx, bad)).rejects.toMatchObject(missing);
    await expect(mintRolling(kit.ctx, bad, 'A')).rejects.toMatchObject(missing);
  });
});
