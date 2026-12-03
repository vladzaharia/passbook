// E6-05: a release, a rollback, an approval and the system backfill stage nothing for a wallet that is off, held,
// revoked or not in the org's plan; the same calls go through once it is open.
import { afterEach, describe, expect, it } from 'vitest';
import type { JobOf } from '../../jobs/types.ts';
import { all, first, run } from '../../platform/db.ts';
import { getLatestRelease } from '../templates/repo-releases.ts';
import { assertWalletOpen } from './projection-release-service.ts';
import {
  approveProjectionCandidate,
  publishProjectionRelease,
  rollbackProjectionRelease,
} from './projection-service.ts';
import { runSystemProjection } from './projection-system.ts';
import {
  candidateOf,
  installV2Env,
  jobCtx,
  type Kit,
  released,
  request,
  S,
  setup,
  updateCompiler,
} from './projection-v2-test-fixtures.ts';

installV2Env();

let reopen: (() => Promise<void>) | null = null;
let reopenCompiler: (() => void) | null = null;
afterEach(async () => {
  reopenCompiler?.();
  reopenCompiler = null;
  await reopen?.();
  reopen = null;
});

/** The account table's own triggers forbid editing an enrolment without its event; a test sets the state directly. */
async function setAccount(orgId: string, set: string): Promise<void> {
  const db = S.env.DB;
  const triggers = await all<{ name: string; sql: string }>(
    db,
    "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'wallet_provider_accounts'",
  );
  for (const t of triggers) await run(db, `DROP TRIGGER "${t.name}"`);
  try {
    await run(db, `UPDATE wallet_provider_accounts SET ${set} WHERE org_id = ?`, [orgId]);
  } finally {
    for (const t of triggers) await run(db, t.sql);
  }
}

const CLOSINGS = {
  off: ['enabled_at = NULL', 'enabled_at = 1'],
  held: ['platform_hold_at = 1', 'platform_hold_at = NULL'],
  revoked: ['revoked_at = 1', 'revoked_at = NULL'],
} as const;

async function close(kit: Kit, how: keyof typeof CLOSINGS | 'unentitled') {
  const db = S.env.DB;
  if (how === 'unentitled') {
    await run(
      db,
      "INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'wallet.google', '0', 1)",
      [kit.orgId],
    );
    reopen = async () => {
      await run(
        db,
        "DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = 'wallet.google'",
        [kit.orgId],
      );
    };
    return;
  }
  const [closed, open] = CLOSINGS[how];
  await setAccount(kit.orgId, closed);
  reopen = () => setAccount(kit.orgId, open);
}

const body = (kit: Kit, c: { id: string; candidateHash: string }) => ({
  ...kit.scope,
  candidateId: c.id,
  candidateHash: c.candidateHash,
});

describe.each(['off', 'held', 'revoked', 'unentitled'] as const)('wallet %s', (how) => {
  it('refuses to approve, release and roll back, then allows them once open', async () => {
    const kit = await setup();
    const candidate = await candidateOf(kit, request());
    await close(kit, how);
    const code = how === 'unentitled' ? 'FEATURE_NOT_INCLUDED' : 'WALLET_PROVIDER_DISABLED';
    const approve = () =>
      approveProjectionCandidate(kit.ctx, kit.reviewer, kit.templateId, candidate.id, {
        ...kit.scope,
        candidateHash: candidate.candidateHash,
      });
    await expect(approve()).rejects.toMatchObject({ code });
    await expect(
      publishProjectionRelease(kit.ctx, kit.author, kit.templateId, {
        ...body(kit, candidate),
        approvalId: 'x',
        expectedGeneration: 0,
      }),
    ).rejects.toMatchObject({ code });
    if (how === 'unentitled')
      await expect(
        rollbackProjectionRelease(kit.ctx, kit.author, kit.templateId, {
          ...kit.scope,
          releaseId: 'x',
          candidateHash: candidate.candidateHash,
          expectedGeneration: 2,
          reason: 'test',
        }),
      ).rejects.toMatchObject({ code });
    expect(
      await getLatestRelease(S.env.DB, { ...kit.scope, templateId: kit.templateId }),
    ).toBeNull();

    await reopen?.();
    reopen = null;
    const approval = await approve();
    const release = await publishProjectionRelease(kit.ctx, kit.author, kit.templateId, {
      ...body(kit, candidate),
      approvalId: approval.id,
      expectedGeneration: 0,
    });
    expect(release.generation).toBe(1);
  });

  it('skips the system backfill job instead of staging a release', async () => {
    const kit = await setup();
    await close(kit, how);
    const job: JobOf<'wallet.projection_system'> = {
      kind: 'wallet.projection_system',
      orgId: kit.orgId,
      mode: 'live',
      templateId: kit.templateId,
      sourceReleaseId: kit.sourceId,
      version: kit.version,
      provider: 'google',
    };
    await expect(runSystemProjection(jobCtx(kit.ctx), job)).resolves.toBeUndefined();
    expect(
      await getLatestRelease(S.env.DB, { ...kit.scope, templateId: kit.templateId }),
    ).toBeNull();
  });
});

describe.each(['off', 'held'] as const)('rollback while the wallet is %s', (how) => {
  it('records the pointer and sends nothing', async () => {
    const kit = await setup();
    const first = await candidateOf(kit, request());
    const one = await released(kit, first, 0);
    const undo = updateCompiler();
    reopenCompiler = undo;
    await released(kit, await candidateOf(kit, request()), 1);
    await close(kit, how);
    const head = await rollbackProjectionRelease(kit.ctx, kit.author, kit.templateId, {
      ...kit.scope,
      releaseId: one.id,
      candidateHash: first.candidateHash,
      expectedGeneration: 2,
      reason: 'test',
    });
    expect(head.generation).toBe(3);
    expect(
      (await getLatestRelease(S.env.DB, { ...kit.scope, templateId: kit.templateId }))?.id,
    ).toBe(head.id);
  });
});

describe("the candidate's own enrolment", () => {
  /** A copy of the org's account for a brand, with its own hold state; the account triggers are lifted for the insert. */
  async function brandAccount(kit: Kit, held: boolean): Promise<string> {
    const db = S.env.DB;
    await run(
      db,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES ('brand-e2', ?, 'Brand', '{}', 'active', 1, 1, 1)`,
      [kit.orgId],
    );
    const triggers = await all<{ name: string; sql: string }>(
      db,
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'wallet_provider_accounts'",
    );
    for (const t of triggers) await run(db, `DROP TRIGGER "${t.name}"`);
    try {
      await run(
        db,
        `INSERT INTO wallet_provider_accounts (id, org_id, mode, provider, revision, credential_id, created_at, updated_at,
           credential_source_id, enabled_at, platform_hold_at, brand_id)
         SELECT 'acct-brand-e2', org_id, mode, provider, revision, credential_id, created_at, updated_at,
           credential_source_id, enabled_at, ?, 'brand-e2'
         FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'live' AND provider = 'google' AND brand_id IS NULL`,
        [held ? 1 : null, kit.orgId],
      );
    } finally {
      for (const t of triggers) await run(db, t.sql);
    }
    return 'acct-brand-e2';
  }

  it('stops on a brand account held on its own while the org enrolment is open', async () => {
    const kit = await setup();
    const id = await brandAccount(kit, true);
    await expect(
      assertWalletOpen(S.env.DB, { ...kit.scope, templateId: kit.templateId }, id),
    ).rejects.toMatchObject({
      code: 'WALLET_PROVIDER_DISABLED',
    });
    await expect(
      assertWalletOpen(S.env.DB, { ...kit.scope, templateId: kit.templateId }, null),
    ).resolves.toBeUndefined();
  });

  it('does not take an account of another org, mode or provider', async () => {
    const kit = await setup();
    const row = await first<{ id: string }>(
      S.env.DB,
      'SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = ?',
      [kit.orgId, 'live'],
    );
    if (!row) throw new Error('No account.');
    await expect(
      assertWalletOpen(S.env.DB, { ...kit.scope, templateId: kit.templateId }, row.id),
    ).resolves.toBeUndefined();
    await expect(
      assertWalletOpen(
        S.env.DB,
        { ...kit.scope, templateId: kit.templateId, orgId: 'other-org' },
        row.id,
      ),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/WALLET_PROVIDER_DISABLED|FEATURE_NOT_INCLUDED/),
    });
  });
});
