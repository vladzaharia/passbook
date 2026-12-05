import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { presentationForPass } from '../public/presentation.ts';
import { getPassDetail, getVersionDetail } from './detail.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { readScanCodeSeal } from './repo-scan-code-seal.ts';
import { mintRolling } from './rolling-emit.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { scanCodeDenyValue } from './scan-code-deny.ts';
import { revealScanCode } from './scan-code-seal.ts';
import { setupCodeKit } from './scan-code-test-fixtures.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit());
});
afterEach(() => setAtRest());

const on = () => setAtRest({ column: true, redact: true });
const storedJson = async (id: string) =>
  (
    await first<{ pass_json: string }>(
      kit.env.DB,
      'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
      [id],
    )
  )?.pass_json ?? '';
const realCode = async (id: string) => {
  const pass = await getPass(kit.env.DB, id);
  if (!pass) throw new Error('Missing pass');
  const code = await revealScanCode(
    kit.env,
    pass,
    await readScanCodeSeal(kit.env.DB, pass.orgId, id),
  );
  if (!code) throw new Error('No code');
  return code;
};
const dropSeal = (id: string) =>
  run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [id]);

describe('emitters with the switches off', () => {
  it('show the code the stored JSON holds', async () => {
    const made = await make();
    const code = made.scanCode as string;
    expect(await storedJson(made.id)).toContain(code);
    const detail = await getPassDetail(kit.ctx, made.id, null);
    expect(JSON.stringify(detail.passJson)).toContain(code);
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    expect((await presentationForPass(kit.ctx, pass)).barcode?.message).toBe(code);
    expect(scanCodeDenyValue(pass)).toBe(code);
  });
});

describe('emitters with the switches on', () => {
  it('open the code on the detail and the holder page, and empty it in version history', async () => {
    on();
    const made = await make();
    const code = await realCode(made.id);
    const stored = await storedJson(made.id);
    expect(stored).toContain(SCAN_CODE_SENTINEL);
    expect(stored).not.toContain(code);
    const detail = await getPassDetail(kit.ctx, made.id, null);
    expect(JSON.stringify(detail.passJson)).toContain(code);
    expect(JSON.stringify(detail.passJson)).not.toContain(SCAN_CODE_SENTINEL);
    const version = await getVersionDetail(kit.ctx, made.id, 1, null);
    expect(JSON.stringify(version.passJson)).not.toContain(code);
    expect(JSON.stringify(version.passJson)).not.toContain(SCAN_CODE_SENTINEL);
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    expect((await presentationForPass(kit.ctx, pass)).barcode?.message).toBe(code);
    expect(scanCodeDenyValue(pass)).toBe(SCAN_CODE_SENTINEL);
  });

  it('puts neither the code nor the placeholder in the mail', async () => {
    on();
    const made = await make();
    const code = await realCode(made.id);
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
      passId: pass.id,
      to: 'holder-code@example.com',
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
    const sent = kit.mailer.sent.at(-1);
    const body = `${sent?.text ?? ''}${sent?.html ?? ''}`;
    expect(body.length).toBeGreaterThan(0);
    expect(body).not.toContain(code);
    expect(body).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('shows a rolling pass neither the static code nor the placeholder, and mints from the real one', async () => {
    on();
    const made = await make();
    const code = await realCode(made.id);
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    await startRolling(kit, pass);
    const minted = await mintRolling(kit.ctx, pass, 'A');
    expect(minted?.scanCode).toBe(code);
    const holder = await presentationForPass(kit.ctx, pass);
    expect(holder.rolling).toBe(true);
    expect(holder.barcode).toBeNull();
  });

  it('answers 503 SCAN_CODE_SEAL_MISSING when the seal is gone', async () => {
    on();
    const made = await make();
    await dropSeal(made.id);
    await expect(getPassDetail(kit.ctx, made.id, null)).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
      status: 503,
    });
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    await expect(presentationForPass(kit.ctx, pass)).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
      status: 503,
    });
  });

  it('emits a 26-character row with no seal as its own code', async () => {
    const made = await make();
    const code = made.scanCode as string;
    on();
    await dropSeal(made.id);
    const pass = await getPass(kit.env.DB, made.id);
    expect(pass?.scanCode).toBe(code);
    const detail = await getPassDetail(kit.ctx, made.id, null);
    expect(JSON.stringify(detail.passJson)).toContain(code);
  });
});
