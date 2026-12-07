import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { presentationForPass } from '../public/presentation.ts';
import { pageModel } from '../public/service.ts';
import { getPassDetail, getVersionDetail } from './detail.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { mintRolling } from './rolling-emit.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf, setupCodeKit } from './scan-code-test-fixtures.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit({ inField: true }));
  tools = codeToolsOf(kit);
});
afterEach(() => setAtRest());

const text = (v: unknown) => JSON.stringify(v);
/** What a reader of the stored JSON saw before the seam: the parsed JSON without the device token. */
const preSeam = (stored: string) => {
  const json = JSON.parse(stored) as Record<string, unknown>;
  delete json.authenticationToken;
  return json;
};
const mailBody = async (id: string) => {
  const pass = await tools.passOf(id);
  const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
    passId: id,
    to: `holder-${id}@example.com`,
    attach: false,
    expected: pass,
  });
  await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
  const sent = kit.mailer.sent.at(-1);
  return `${sent?.subject ?? ''}${sent?.text ?? ''}${sent?.html ?? ''}`;
};

describe.each(AT_REST_STATES)('emitters, $name', ({ redact }) => {
  const made = async () => {
    setAtRest({ redact });
    const m = await make();
    return { id: m.id, code: await tools.realCode(m.id) };
  };

  it('shows the code on the detail, the holder page and the page model, and empties history', async () => {
    const { id, code } = await made();
    const stored = await tools.storedJson(id);
    expect(stored.includes(code)).toBe(!redact);
    expect(stored.includes(SCAN_CODE_SENTINEL)).toBe(redact);
    const detail = text((await getPassDetail(kit.ctx, id, null)).passJson);
    expect(detail).toContain(`Code ${code}`);
    expect(detail).not.toContain(SCAN_CODE_SENTINEL);
    const version = text((await getVersionDetail(kit.ctx, id, 1, null)).passJson);
    expect(version).not.toContain(SCAN_CODE_SENTINEL);
    expect(version.includes(code)).toBe(!redact);
    const pass = await tools.passOf(id);
    expect((await presentationForPass(kit.ctx, pass)).barcode?.message).toBe(code);
    const model = text((await pageModel(kit.ctx, pass)).passJson);
    expect(model).toContain(`Code ${code}`);
    expect(model).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('returns what was stored, byte for byte, when the stored JSON holds the code', async () => {
    const { id, code } = await made();
    const stored = await tools.storedJson(id);
    const expected = text(preSeam(redact ? stored.split(SCAN_CODE_SENTINEL).join(code) : stored));
    expect(text((await getPassDetail(kit.ctx, id, null)).passJson)).toBe(expected);
    if (!redact)
      expect(text((await getVersionDetail(kit.ctx, id, 1, null)).passJson)).toBe(expected);
  });

  it('keeps the code and its placeholder out of the mail while the placeholder is stored', async () => {
    const { id, code } = await made();
    const body = await mailBody(id);
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain(SCAN_CODE_SENTINEL);
    if (redact) expect(body).not.toContain(code);
  });

  it('shows a rolling pass no static code, no placeholder and no barcode on any holder surface', async () => {
    const { id, code } = await made();
    const pass = await tools.passOf(id);
    await startRolling(kit, pass);
    expect((await mintRolling(kit.ctx, pass, 'A'))?.scanCode).toBe(code);
    const holder = await presentationForPass(kit.ctx, pass);
    expect(holder.rolling).toBe(true);
    expect(holder.barcode).toBeNull();
    const seen = [text(holder), text(await pageModel(kit.ctx, pass)), await mailBody(id)];
    for (const out of seen) {
      expect(out).not.toContain(code);
      expect(out).not.toContain(SCAN_CODE_SENTINEL);
    }
    expect(seen[1]).toContain('Alex Morgan');
  });
});

describe('a null column with the placeholder stored', () => {
  it('answers SCAN_CODE_SEAL_MISSING on the detail, never the placeholder', async () => {
    setAtRest({ redact: true });
    const { id } = await make();
    await tools.setColumn(id, null);
    await expect(getPassDetail(kit.ctx, id, null)).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
      status: 503,
    });
  });

  it('answers SCAN_CODE_SEAL_MISSING on the holder presentation of a current pass', async () => {
    setAtRest({ redact: true });
    const { id } = await make();
    await tools.setColumn(id, null);
    await expect(presentationForPass(kit.ctx, await tools.passOf(id))).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
      status: 503,
    });
  });
});
