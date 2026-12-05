// M4 (design 2.6): a new Google instance takes its pass brand's enrolment, else the org's, through the offer path.
import { afterEach, describe, expect, it } from 'vitest';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, first, run } from '../../platform/db.ts';
import { fixture, restore } from './google-runtime-test-fixtures.ts';
import { claimWalletOperation, getWalletInstance, newWalletClaimHandle } from './instance.ts';
import { issueWalletOffer, listWalletOffers } from './offers.ts';
import { eligibleWalletProvider, offerStillCurrent } from './offers-eligibility.ts';
import { offerPassSnapshot } from './offers-snapshot.ts';
import { newInstanceRoute } from './repo-brand-route.ts';
import { walletJobCtx } from './wallet-job-ctx-test-fixtures.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
});

/** Runs `fn` with every BEFORE `event` guard of `tables` dropped; the guards' own SQL is restored after. */
async function withoutGuards(
  db: D1Database,
  event: 'INSERT' | 'UPDATE',
  tables: string[],
  fn: () => Promise<unknown>,
) {
  const guards = await all<{ name: string; sql: string }>(
    db,
    `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE ?
     AND tbl_name IN (${tables.map(() => '?').join(', ')})`,
    [`%BEFORE ${event}%`, ...tables],
  );
  for (const g of guards) await run(db, `DROP TRIGGER "${g.name}"`);
  try {
    await fn();
  } finally {
    for (const g of guards) await run(db, g.sql);
  }
}

async function copyRow(
  db: D1Database,
  table: string,
  id: string,
  over: Record<string, string | number | null>,
) {
  const cols = (
    await all<{ name: string }>(db, `SELECT name FROM pragma_table_info('${table}')`)
  ).map((c) => c.name);
  await run(
    db,
    `INSERT INTO ${table} (${cols.join(', ')}) SELECT ${cols.map((c) => (c in over ? '?' : c)).join(', ')}
     FROM ${table} WHERE id = ?`,
    [...cols.filter((c) => c in over).map((c) => over[c] ?? null), id],
  );
}

/**
 * The released Google design's account becomes brand A's enrolment; the org gets its own enrolment with no
 * release, and a newer head is bound to brand B's enrolment. Copies keep the fixture's shape, so their insert
 * guards are lifted for the copy only.
 */
async function world() {
  const { f } = await fixture();
  const db = f.kit.env.DB;
  const orgId = f.pass.orgId;
  const now = Date.now();
  for (const id of ['nb-a', 'nb-b'])
    await run(
      db,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, ?, '{}', 'active', 1, ?, ?)`,
      [id, orgId, id, now, now],
    );
  const brandA = await first<{ id: string }>(
    db,
    "SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND provider = 'google' AND mode = 'live'",
    [orgId],
  );
  const head = await first<{
    id: string;
    candidateId: string;
    approvalId: string;
    generation: number;
  }>(
    db,
    `SELECT r.id, r.candidate_id AS candidateId, r.approval_id AS approvalId, r.generation
     FROM template_release_heads h JOIN template_releases r ON r.id = h.release_id
     WHERE h.template_id = ? AND h.provider = 'google'`,
    [f.pass.templateId],
  );
  if (!brandA || !head) throw new Error('fixture');
  await withoutTrigger(db, 'wallet_provider_accounts_brand_immutable', () =>
    run(db, "UPDATE wallet_provider_accounts SET brand_id = 'nb-a' WHERE id = ?", [brandA.id]),
  );
  const tables = [
    'wallet_provider_accounts',
    'template_candidates',
    'template_approvals',
    'template_releases',
  ];
  await withoutGuards(db, 'INSERT', tables, async () => {
    await copyRow(db, 'wallet_provider_accounts', brandA.id, { id: 'nb-org', brand_id: null });
    await copyRow(db, 'wallet_provider_accounts', brandA.id, { id: 'nb-b-acct', brand_id: 'nb-b' });
    await copyRow(db, 'template_candidates', head.candidateId, {
      id: 'nb-b-cand',
      provider_account_id: 'nb-b-acct',
    });
    await copyRow(db, 'template_approvals', head.approvalId, {
      id: 'nb-b-appr',
      candidate_id: 'nb-b-cand',
    });
    await copyRow(db, 'template_releases', head.id, {
      id: 'nb-b-rel',
      candidate_id: 'nb-b-cand',
      approval_id: 'nb-b-appr',
      generation: head.generation + 1,
    });
  });
  const moved = await first<{ id: string }>(
    db,
    "SELECT release_id AS id FROM template_release_heads WHERE template_id = ? AND provider = 'google'",
    [f.pass.templateId],
  );
  if (moved?.id !== 'nb-b-rel')
    await run(
      db,
      "UPDATE template_release_heads SET release_id = 'nb-b-rel' WHERE template_id = ? AND provider = 'google'",
      [f.pass.templateId],
    );
  return { f, db, released: head.id, brandA: brandA.id };
}

const setBrand = (db: D1Database, passId: string, brandId: string | null) =>
  withoutTrigger(db, 'passes_brand_immutable', () =>
    run(db, 'UPDATE passes SET brand_id = ? WHERE id = ?', [brandId, passId]),
  );
async function newPass(w: Awaited<ReturnType<typeof world>>, brandId: string | null, n: number) {
  const p = await w.f.kit.pass({ holderEmail: `nb${n}@example.test` });
  await setBrand(w.db, p.id, brandId);
  return p;
}
async function eligible(w: Awaited<ReturnType<typeof world>>, passId: string) {
  const snapshot = await offerPassSnapshot(w.f.kit.ctx, passId);
  if (!snapshot) throw new Error('snapshot');
  return { snapshot, eligible: await eligibleWalletProvider(w.f.kit.ctx, snapshot, 'google') };
}
async function add(w: Awaited<ReturnType<typeof world>>, passId: string) {
  const [offer] = await listWalletOffers(w.f.kit.ctx, passId);
  await issueWalletOffer(w.f.kit.ctx, offer?.href.split('/')[2] ?? '', 'google');
  return getWalletInstance(w.db, {
    orgId: w.f.pass.orgId,
    mode: 'live',
    provider: 'google',
    passId,
  });
}

describe('M4: a new instance is routed by its pass brand', () => {
  it('adds a new brand pass under its brand enrolment, on that account’s own release', async () => {
    const w = await world();
    const p = await newPass(w, 'nb-a', 1);
    const { eligible: e } = await eligible(w, p.id);
    expect(e?.approved.release.id).toBe(w.released);
    expect(e?.runtimeScope.accountId).toBe(w.brandA);
    const instance = await add(w, p.id);
    expect(instance?.accountId).toBe(w.brandA);
    expect(instance?.identityProjectionReleaseId).toBe(w.released);
  });

  it('keeps an existing instance on its own account after its routing changes', async () => {
    const w = await world();
    const p = await newPass(w, 'nb-a', 2);
    expect((await add(w, p.id))?.accountId).toBe(w.brandA);
    // The pass now routes to the org enrolment, which has no release: the issued object stays where it is.
    await setBrand(w.db, p.id, null);
    const { eligible: e } = await eligible(w, p.id);
    expect(e?.runtimeScope.accountId).toBe(w.brandA);
    expect(e?.approved.release.id).toBe(w.released);
    expect(e && (await offerStillCurrent(w.f.kit.ctx, e))).toBe(true);
  });

  it('refuses another account’s release to a new instance', async () => {
    const w = await world();
    const forA = (await eligible(w, (await newPass(w, 'nb-a', 3)).id)).eligible;
    if (!forA) throw new Error('eligible');
    // An org pass routes to the org enrolment: brand A's release is not its own, and the head is brand B's.
    const { snapshot, eligible: e } = await eligible(w, (await newPass(w, null, 4)).id);
    expect(e).toBeNull();
    // The database refuses it too, not only the TypeScript choice.
    expect(await offerStillCurrent(w.f.kit.ctx, { ...forA, snapshot })).toBe(false);
  });

  it('refuses a claim by a brand-B operation that names brand A’s release', async () => {
    const w = await world();
    const pass = await newPass(w, 'nb-a', 5);
    const instance = await add(w, pass.id);
    if (!instance) throw new Error('instance');
    // Brand B's own release fails the insert-time proof here (its candidate is a copy), so the instance is
    // issued on brand A, then moved to brand B's enrolment with its delivered operation pending again.
    await setBrand(w.db, pass.id, 'nb-b');
    await withoutGuards(w.db, 'UPDATE', ['wallet_provider_instances'], () =>
      run(w.db, "UPDATE wallet_provider_instances SET account_id = 'nb-b-acct' WHERE id = ?", [
        instance.id,
      ]),
    );
    const setRelease = (releaseId: string) =>
      withoutGuards(w.db, 'UPDATE', ['wallet_provider_instance_operations'], () =>
        run(
          w.db,
          `UPDATE wallet_provider_instance_operations SET projection_release_id = ?, state = 'pending',
           attempts = 0, claim_hash = NULL, claim_expires_at = NULL, next_attempt_at = NULL WHERE instance_id = ?`,
          [releaseId, instance.id],
        ),
      );
    const claim = () =>
      claimWalletOperation(walletJobCtx(w.db), {
        orgId: instance.orgId,
        mode: instance.mode,
        provider: 'google',
        instanceId: instance.id,
        version: instance.desiredVersion,
        claimHandle: newWalletClaimHandle(),
        now: Date.now(),
      });
    // Brand A's release is superseded by brand B's head; R9 keeps it for brand A's instances only.
    await setRelease(w.released);
    expect(await claim()).toBe('not_claimable');
    // The same operation on brand B's head is claimable: only the release's account refused it.
    await setRelease('nb-b-rel');
    expect(await claim()).toBe('claimed');
  });

  it.each([
    ['held', 'platform_hold_at = 1'],
    ['off', 'enabled_at = NULL'],
  ])('a %s brand falls back to the org account', async (_name, set) => {
    const w = await world();
    const p = await newPass(w, 'nb-a', 6);
    const route = () =>
      newInstanceRoute(w.db, { id: p.id, orgId: p.orgId, mode: 'live' }, 'google', w.brandA);
    expect(await route()).toEqual({ accountId: w.brandA, headRoutes: true });
    const update = () =>
      withoutGuards(w.db, 'UPDATE', ['wallet_provider_accounts'], () =>
        run(w.db, `UPDATE wallet_provider_accounts SET ${set} WHERE id = ?`, [w.brandA]),
      );
    await update();
    try {
      expect(await route()).toEqual({ accountId: 'nb-org', headRoutes: false });
    } finally {
      await withoutGuards(w.db, 'UPDATE', ['wallet_provider_accounts'], () =>
        run(
          w.db,
          'UPDATE wallet_provider_accounts SET platform_hold_at = NULL, enabled_at = 1 WHERE id = ?',
          [w.brandA],
        ),
      );
    }
  });

  it('falls back to the org account when the brand issuer is retired', async () => {
    const w = await world();
    const p = await newPass(w, 'nb-a', 8);
    const route = () =>
      newInstanceRoute(w.db, { id: p.id, orgId: p.orgId, mode: 'live' }, 'google', w.brandA);
    expect(await route()).toEqual({ accountId: w.brandA, headRoutes: true });
    // The fixture enrolment has no issuer row: give the brand one, then retire it (retirement is final).
    await withoutGuards(w.db, 'INSERT', ['wallet_credentials'], () =>
      run(
        w.db,
        `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint, created_at, updated_at)
         VALUES ('nb-issuer', 'org', ?, 'live', 'google', ?, 'nb-a', 1, 1)`,
        [p.orgId, 'a'.repeat(64)],
      ),
    );
    await withoutGuards(w.db, 'UPDATE', ['wallet_provider_accounts'], () =>
      run(
        w.db,
        "UPDATE wallet_provider_accounts SET credential_source_id = 'nb-issuer' WHERE id = ?",
        [w.brandA],
      ),
    );
    expect(await route()).toEqual({ accountId: w.brandA, headRoutes: true });
    await run(w.db, "UPDATE wallet_credentials SET retired_at = 1 WHERE id = 'nb-issuer'");
    expect(await route()).toEqual({ accountId: 'nb-org', headRoutes: false });
  });

  it('offers nothing when no account is routed and the head fails the brand guard', async () => {
    const w = await world();
    const p = await newPass(w, null, 7);
    // Brand accounts exist but the org has no account here: the route is NULL, and brand B's head is refused.
    await withoutGuards(w.db, 'UPDATE', ['wallet_provider_accounts'], () =>
      run(w.db, "UPDATE wallet_provider_accounts SET mode = 'test' WHERE id = 'nb-org'"),
    );
    try {
      const route = await newInstanceRoute(
        w.db,
        { id: p.id, orgId: p.orgId, mode: 'live' },
        'google',
        'nb-b-acct',
      );
      expect(route).toEqual({ accountId: null, headRoutes: false });
      expect((await eligible(w, p.id)).eligible).toBeNull();
    } finally {
      await withoutGuards(w.db, 'UPDATE', ['wallet_provider_accounts'], () =>
        run(w.db, "UPDATE wallet_provider_accounts SET mode = 'live' WHERE id = 'nb-org'"),
      );
    }
  });
});
