import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { run } from '../../platform/db.ts';
import { rotateCode } from '../channels/replace.ts';
import * as replaceable from '../channels/replaceable.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { claimEligible } from './claim-eligible.ts';
import { specDesignOf } from './pdf-spec.ts';
import { claimBaseFor } from './pdf-spec-sheet.ts';
import { BLOCK, type ClaimKit, claimKit } from './print-claims-test-fixtures.ts';
import * as claimsRepo from './repo-claims.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: [await (await import('./print-claims-design-fixtures.ts')).claimDesign()],
}));
vi.mock('./repo-claims.ts', async (original) => {
  const mod = await original<typeof import('./repo-claims.ts')>();
  return { ...mod, claimedActivePrintId: vi.fn(mod.claimedActivePrintId) };
});

let ck: ClaimKit;
beforeAll(async () => {
  ck = await claimKit();
});

const hrefOf = async (code: string) => {
  const res = await ck.claim(code);
  const body = PrintClaimSchema.parse(await res.json());
  return body.buttons.find((b) => b.provider === 'apple')?.href ?? '';
};
const serialOf = async (id: string) => (await getPass(ck.kit.env.DB, id))?.serial;
const delivered = async (code: string) =>
  expect((await ck.get(await hrefOf(code))).status).toBe(200);

describe('rotation keys on delivery', () => {
  it('rotates a delivered print when paper goes off', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    const res = await ck.admin('PUT', `/passes/${p.pass.id}/channels`, {
      channels: { paper: 'off' },
    });
    expect(res.status).toBe(200);
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('only voids a print that was claimed but not delivered', async () => {
    const p = await ck.printed();
    await hrefOf(p.print.code);
    const before = await serialOf(p.pass.id);
    expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
      200,
    );
    expect(await serialOf(p.pass.id)).toBe(before);
  });

  it('rotates when a delivery lands after the first check', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    vi.mocked(claimsRepo.claimedActivePrintId).mockResolvedValueOnce(null);
    expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
      200,
    );
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('keeps a delivered grant through the purge', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    await run(ck.kit.env.DB, 'UPDATE print_claim_grants SET expires_at = 1 WHERE print_id = ?', [
      p.print.id,
    ]);
    await claimsRepo.purgeGrants(ck.kit.env.DB, Number.MAX_SAFE_INTEGER);
    expect(await claimsRepo.printDelivered(ck.kit.env.DB, p.print.id)).toBe(true);
  });
});

describe('an in-place code replace', () => {
  it('does not push a new code to a delivered copy without an authority', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    const code = (await getPass(ck.kit.env.DB, p.pass.id))?.scanCode;
    const res = await rotateCode(
      { ...ck.kit.ctx, env: ck.kit.env },
      p.pass.id,
      'channel_replace:t',
    );
    expect(res).toBe('unsupported');
    expect(await serialOf(p.pass.id)).toBe(before);
    expect((await getPass(ck.kit.env.DB, p.pass.id))?.scanCode).toBe(code);
  });
});

describe('one rule for drawing and accepting a claim code', () => {
  const paper = resolvePaper({ ...BLOCK, add: true });
  const spec = specDesignOf(paper);
  const pass = { templateId: 't', templateVersion: '1' };
  const ctx = () => ({ ...ck.kit.ctx, env: ck.kit.env });

  it('needs a replaceable credential', async () => {
    const spy = vi.spyOn(replaceable, 'passReplaceable');
    spy.mockResolvedValue(false);
    expect(await claimEligible(ctx(), pass, { add: true, holder: true }, spec)).toBe(false);
    spy.mockResolvedValue(true);
    expect(await claimEligible(ctx(), pass, { add: true, holder: true }, spec)).toBe(true);
    expect(await claimEligible(ctx(), pass, { add: false, holder: true }, spec)).toBe(false);
    expect(await claimEligible(ctx(), pass, { add: true, holder: false }, spec)).toBe(false);
    spy.mockRestore();
  });

  it('draws no code link for a static credential', async () => {
    const spy = vi.spyOn(replaceable, 'passReplaceable');
    const full = { ...paper, add: true as const, holder: true };
    spy.mockResolvedValue(false);
    expect(await claimBaseFor(ctx(), pass as never, full, spec)).toBeUndefined();
    spy.mockResolvedValue(true);
    expect(await claimBaseFor(ctx(), pass as never, full, spec)).toBeTruthy();
    spy.mockRestore();
  });
});
