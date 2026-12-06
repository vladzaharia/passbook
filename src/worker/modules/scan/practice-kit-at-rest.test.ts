import { afterEach, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import { run } from '../../platform/db.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { getPracticeKit, practicePrintCodes } from './practice-kit.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';

setupPairingAuthorityFixture();
afterEach(() => setAtRest());

const STATES = [
  ['both switches off', { column: false, redact: false }],
  ['column on', { column: true, redact: false }],
  ['redact on', { column: false, redact: true }],
  ['both switches on', { column: true, redact: true }],
] as const;

describe.each(STATES)('the practice kit with %s', (_name, state) => {
  it('digests and returns each pass real code', async () => {
    setAtRest(state);
    const sessionId = await liveSession();
    const staffId = await staffMember('Ola');
    const { body } = await sync(await headers(), sessionId, staffId);
    expect(body.passes.length).toBeGreaterThan(0);
    for (const p of body.passes) {
      const real = await kit.codeOf(p.passId);
      expect(p.codeDigest).toBe(await practiceCodeDigest(body.codeSalt, real));
    }
    const view = await getPracticeKit(kit.ctx, await liveRow(sessionId), staffId);
    expect(view.passes.map((p) => p.codeDigest)).toEqual(body.passes.map((p) => p.codeDigest));
    const codes = await practicePrintCodes(kit.ctx, kit.org.id, sessionId, staffId);
    expect(codes.map((c) => c.passId).sort()).toEqual(body.passes.map((p) => p.passId).sort());
    for (const c of codes) {
      expect(c.scanCode).toBe(await kit.codeOf(c.passId));
      expect(c.scanCode).not.toMatch(/^[0-9a-f]{64}$/);
      expect(c.scanCode).not.toBe(SCAN_CODE_SENTINEL);
    }
  });
});

it('lists a pass whose seal is gone without a digest and keeps the rest', async () => {
  setAtRest({ column: true, redact: true });
  const sessionId = await liveSession();
  const staffId = await staffMember('Pia');
  const { body } = await sync(await headers(), sessionId, staffId);
  const lost = body.passes[0]?.passId ?? '';
  await run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id=?', [lost]);
  const view = await getPracticeKit(kit.ctx, await liveRow(sessionId), staffId);
  expect(view.passes.find((p) => p.passId === lost)?.codeDigest).toBeNull();
  expect(view.passes.filter((p) => p.codeDigest !== null).length).toBe(body.passes.length - 1);
  const codes = await practicePrintCodes(kit.ctx, kit.org.id, sessionId, staffId);
  expect(codes.map((c) => c.passId)).not.toContain(lost);
});

async function liveRow(sessionId: string) {
  const row = await scanningSessionRow(kit.env.DB, kit.org.id, sessionId);
  if (!row) throw new Error('no session');
  return row;
}
