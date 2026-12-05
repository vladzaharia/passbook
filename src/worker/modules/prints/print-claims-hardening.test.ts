import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { createJobContext } from '../../platform/service-context.ts';
import * as replaceable from '../channels/replaceable.ts';
import * as transfer from '../passes/credential-transfer.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { claimEligible } from './claim-eligible.ts';
import { handleClaimedRotate } from './claim-rotate.ts';
import { specDesignOf } from './pdf-spec.ts';
import { BLOCK, type ClaimKit, claimKit } from './print-claims-test-fixtures.ts';
import * as printsRepo from './repo.ts';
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
  const body = PrintClaimSchema.parse(await (await ck.claim(code)).json());
  return body.buttons.find((b) => b.provider === 'apple')?.href ?? '';
};
const serialOf = async (id: string) => (await getPass(ck.kit.env.DB, id))?.serial;
const delivered = async (code: string) =>
  expect((await ck.get(await hrefOf(code))).status).toBe(200);
const jobCtx = () => createJobContext(ck.kit.env, 'test', { clock: ck.kit.clock });
const rotateJob = (p: Awaited<ReturnType<ClaimKit['printed']>>, orgId = p.pass.orgId) =>
  ({
    kind: 'prints.claimed_rotate',
    orgId,
    passId: p.pass.id,
    printId: p.print.id,
  }) as const;
const endPrint = (id: string) =>
  run(
    ck.kit.env.DB,
    "UPDATE pass_prints SET status = 'voided', voided_at = ?, void_cause = 'new_code' WHERE id = ?",
    [ck.kit.clock.now(), id],
  );

describe('a rotation that fails after the write', () => {
  it('queues the job and still answers the void', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    vi.mocked(claimsRepo.claimedActivePrintId).mockResolvedValueOnce(null);
    const spy = vi
      .spyOn(transfer, 'startCredentialTransfer')
      .mockRejectedValueOnce(new ConflictError('busy', 'TRANSFER_BUSY'));
    const res = await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`);
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(await serialOf(p.pass.id)).toBe(before);
    expect(ck.kit.queue.sent).toContainEqual(rotateJob(p));
  });
});

describe('a non-AppError failure after the write', () => {
  it('queues the job too', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    vi.mocked(claimsRepo.claimedActivePrintId).mockResolvedValueOnce(null);
    const spy = vi
      .spyOn(transfer, 'startCredentialTransfer')
      .mockRejectedValueOnce(new Error('d1'));
    const res = await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`);
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(ck.kit.queue.sent).toContainEqual(rotateJob(p));
  });
});

describe('the rotation job', () => {
  it('still runs a job queued without an org', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    await endPrint(p.print.id);
    const before = await serialOf(p.pass.id);
    const { orgId: _orgId, ...old } = rotateJob(p);
    await handleClaimedRotate(old, jobCtx());
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('rotates once, however often it is delivered', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    await endPrint(p.print.id);
    const before = await serialOf(p.pass.id);
    await handleClaimedRotate(rotateJob(p), jobCtx());
    const after = await serialOf(p.pass.id);
    expect(after).not.toBe(before);
    await handleClaimedRotate(rotateJob(p), jobCtx());
    expect(await serialOf(p.pass.id)).toBe(after);
  });

  it('refuses a pass of another org', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    await endPrint(p.print.id);
    const before = await serialOf(p.pass.id);
    await handleClaimedRotate(rotateJob(p, 'other-org'), jobCtx());
    expect(await serialOf(p.pass.id)).toBe(before);
  });
});

describe('the purge of delivered grants', () => {
  it('keeps a grant while its rotation is owed, drops it once done', async () => {
    const db = ck.kit.env.DB;
    const p = await ck.printed();
    await delivered(p.print.code);
    await endPrint(p.print.id);
    const far = ck.kit.clock.now() + 1000;
    await claimsRepo.purgeEndedDelivered(db, far);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(true);
    await handleClaimedRotate(rotateJob(p), jobCtx());
    await claimsRepo.purgeEndedDelivered(db, far);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(false);
  });

  it('drops a grant of a print that owes no rotation', async () => {
    const db = ck.kit.env.DB;
    const p = await ck.printed();
    await delivered(p.print.code);
    await run(
      db,
      "UPDATE pass_prints SET status = 'voided', voided_at = 5000, void_cause = 'pass_voided' WHERE id = ?",
      [p.print.id],
    );
    await claimsRepo.purgeEndedDelivered(db, 6000);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(false);
  });

  it('drops a grant whose rotation is owed once the print ended over 30 days ago', async () => {
    const db = ck.kit.env.DB;
    const p = await ck.printed();
    await delivered(p.print.code);
    const day = 86_400_000;
    await run(
      db,
      "UPDATE pass_prints SET status = 'voided', voided_at = 5000, void_cause = 'new_code' WHERE id = ?",
      [p.print.id],
    );
    await claimsRepo.purgeEndedDelivered(db, 5000 + 29 * day);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(true);
    await claimsRepo.purgeEndedDelivered(db, 5000 + 31 * day);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(false);
  });

  it('keeps a grant of a print that ended after the cutoff', async () => {
    const db = ck.kit.env.DB;
    const p = await ck.printed();
    await delivered(p.print.code);
    await run(
      db,
      "UPDATE pass_prints SET status = 'voided', voided_at = 5000, void_cause = 'transfer' WHERE id = ?",
      [p.print.id],
    );
    await claimsRepo.purgeEndedDelivered(db, 5000);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(true);
    await claimsRepo.purgeEndedDelivered(db, 5001);
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(false);
  });
});

describe('what a claim code is checked against', () => {
  it('refuses a template with a static lookup number', async () => {
    const spec = specDesignOf(resolvePaper({ ...BLOCK, add: true }));
    const pass = { templateId: 't', templateVersion: '1' };
    const paper = { add: true, holder: true };
    const spy = vi.spyOn(replaceable, 'passReplaceable').mockResolvedValue(true);
    const manifest = vi.spyOn(printsRepo, 'manifestOf');
    manifest.mockResolvedValue({ scan: { lookup: { input: 'digits' } } } as never);
    expect(await claimEligible(jobCtx(), pass, paper, spec)).toBe(false);
    manifest.mockResolvedValue({ scan: {} } as never);
    expect(await claimEligible(jobCtx(), pass, paper, spec)).toBe(true);
    manifest.mockRestore();
    spy.mockRestore();
  });

  it('refuses when the pass moved to a version with a static lookup, though the print is older', async () => {
    const p = await ck.printed();
    const db = ck.kit.env.DB;
    await run(db, "UPDATE pass_prints SET template_version = 'v0' WHERE id = ?", [p.print.id]);
    const real = printsRepo.manifestOf;
    const manifest = vi
      .spyOn(printsRepo, 'manifestOf')
      .mockImplementation((d, t, v) =>
        v === 'v0'
          ? real(d, t, p.pass.templateVersion)
          : Promise.resolve({ scan: { lookup: { input: 'digits' } } } as never),
      );
    const spy = vi.spyOn(replaceable, 'passReplaceable').mockResolvedValue(true);
    const res = await ck.claim(p.print.code);
    manifest.mockRestore();
    spy.mockRestore();
    expect(res.status).not.toBe(200);
  });

  it("uses the pass's own pair after an identity move, though both templates have the label", async () => {
    const p = await ck.printed();
    const db = ck.kit.env.DB;
    await run(
      db,
      `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at)
       VALUES ('old-tpl', ?, 'old-tpl', 'Old', 'uploaded', 1, 1)`,
      [p.pass.orgId],
    );
    // The same label under both templates; the one under the pass's template would refuse a claim.
    await run(
      db,
      `INSERT INTO template_versions (template_id, version, manifest, pass_json, created_at)
       VALUES ('old-tpl', '1.0.0', '{}', '{}', 1), (?, '1.0.0', '{}', '{}', 1)`,
      [p.pass.templateId],
    );
    await run(
      db,
      "UPDATE pass_prints SET template_id = 'old-tpl', template_version = '1.0.0' WHERE id = ?",
      [p.print.id],
    );
    expect((await ck.claim(p.print.code)).status).toBe(200);
  });

  it('uses the template version the print was made under', async () => {
    const p = await ck.printed();
    const db = ck.kit.env.DB;
    await run(db, "UPDATE pass_prints SET template_version = '9999' WHERE id = ?", [p.print.id]);
    expect((await ck.claim(p.print.code)).status).not.toBe(200);
    await run(db, 'UPDATE pass_prints SET template_version = NULL WHERE id = ?', [p.print.id]);
    expect((await ck.claim(p.print.code)).status).toBe(200);
  });
});
