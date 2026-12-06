// D10c-02: one rate-limited credential holds back every org on it, and nobody else.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { checkWalletCredentials } from '../status/checks-wallet.ts';
import { fixture, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import {
  claimWalletOperation,
  completeWalletOperation,
  listDueWalletOperations,
  newWalletClaimHandle,
} from './instance.ts';
import { issueWalletOffer } from './offers.ts';
import { breakerOpenSql } from './repo-rate-breaker.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.unstubAllGlobals();
});

type World = Awaited<ReturnType<typeof fixture>>['f'];

/** Points the world's Google account at credential `id`, creating it when missing (the fixtures are legacy). */
async function attachCredential(
  f: World,
  instanceId: string,
  id: string,
  scope: 'org' | 'platform' = 'org',
  issuer = id,
) {
  const db = f.kit.env.DB;
  for (const name of [
    'wallet_enrolments_source_guard',
    'wallet_enrolments_switch_off',
    'wallet_enrolments_step',
  ])
    await run(db, `DROP TRIGGER IF EXISTS ${name}`);
  const known = await first(db, 'SELECT 1 FROM wallet_credentials WHERE id = ?', [id]);
  if (!known)
    await run(
      db,
      `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint,
      created_at, updated_at) VALUES (?, ?, ?, ?, 'google', ?, 'abcd', 1, 1)`,
      [id, scope, scope === 'org' ? f.kit.org.id : null, 'test', await sha256Hex(id)],
    );
  // The issuer is the account's identity_hash; a change to it moves the authority epoch, which this test does not exercise.
  await run(db, 'DROP TRIGGER IF EXISTS wallet_provider_accounts_authority_epoch');
  const issuerHash = await sha256Hex(`issuer:${issuer}`);
  await run(
    db,
    `UPDATE wallet_provider_accounts SET credential_source_id = ?, identity_hash = ?
    WHERE id = (SELECT account_id FROM wallet_provider_instances WHERE id = ?)`,
    [id, issuerHash, instanceId],
  );
}

/** A pending Google upsert of the world's pass, on credential `credentialId`. */
async function pending(
  f: World,
  credentialId: string,
  scope: 'org' | 'platform' = 'org',
  issuer = credentialId,
) {
  // The first tap queues the upsert and answers "preparing".
  await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google').catch(() => undefined);
  const op = await first<{ instanceId: string; version: number; id: string }>(
    f.kit.env.DB,
    `SELECT op.instance_id AS instanceId, op.version, op.id FROM wallet_provider_instance_operations op
    JOIN wallet_provider_instances i ON i.id = op.instance_id
    WHERE i.org_id = ? AND op.kind = 'upsert' ORDER BY op.version DESC LIMIT 1`,
    [f.kit.org.id],
  );
  if (!op) throw new Error('the fixture queued no operation');
  await attachCredential(f, op.instanceId, credentialId, scope, issuer);
  // The fixture runs the tap's upsert inline; put it back in the queue.
  await run(
    f.kit.env.DB,
    `UPDATE wallet_provider_instance_operations SET state = 'pending', attempts = 0, next_attempt_at = ?,
    claim_hash = NULL, claim_expires_at = NULL, completed_at = NULL, last_result_at = NULL, reason_code = NULL
    WHERE id = ?`,
    [f.kit.clock.now(), op.id],
  );
  const ref = {
    orgId: f.kit.org.id,
    mode: 'live' as const,
    provider: 'google' as const,
    instanceId: op.instanceId,
    version: op.version,
  };
  return { ref, id: op.id, credentialId };
}

const until = (f: World, id: string) =>
  first<{ until: number | null }>(
    f.kit.env.DB,
    `SELECT MAX(i.rate_limited_until) AS until FROM wallet_provider_instances i
    JOIN wallet_provider_accounts a ON a.id = i.account_id WHERE a.credential_source_id = ?`,
    [id],
  ).then((r) => r?.until);
const attempts = (f: World, id: string) =>
  first<{ n: number }>(
    f.kit.env.DB,
    'SELECT attempts AS n FROM wallet_provider_instance_operations WHERE id = ?',
    [id],
  ).then((r) => r?.n);

const nowOf = (f: World) => f.kit.clock.now();

async function rateLimit(f: World, p: Awaited<ReturnType<typeof pending>>, hint: number) {
  const ctx = jobCtxOf(f.kit);
  const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
  expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
  expect(
    await completeWalletOperation(ctx, {
      ...claim,
      result: {
        kind: 'failure',
        reason: 'rate_limited',
        retryable: true,
        retryAfterMs: Math.max(hint, 1_000),
        rateLimitHintMs: hint,
      },
    } as never),
  ).toBe('retry');
}

describe('per-credential rate breaker', () => {
  it('holds back another org on the same credential and issuer, not one with its own, and clears on expiry', async () => {
    const { f: a } = await fixture();
    const { f: b } = await fixture();
    const { f: c } = await fixture();
    const pa = await pending(a, 'shared-credential', 'platform');
    const pb = await pending(b, 'shared-credential', 'platform');
    const pc = await pending(c, 'own-credential');
    const T = nowOf(a);
    for (const w of [b, c]) w.kit.clock.set(T);
    await rateLimit(a, pa, 60_000);
    expect(await until(a, pa.credentialId)).toBe(T + 60_000);
    expect(await until(c, pc.credentialId)).toBeNull();

    for (const w of [a, b, c]) w.kit.clock.set(T + 1);
    const rateRow = async (at: number) =>
      (await checkWalletCredentials({ ...jobCtxOf(a.kit), clock: { now: () => at } })).find(
        (r) => r.id === 'wallet-rate-limit',
      );
    expect(await rateRow(T + 1)).toMatchObject({
      state: 'degraded',
      detail: expect.stringContaining('on the platform credential'),
      data: { platform: 1, org: 0, credentials: 1 },
    });
    const due = (await listDueWalletOperations(a.kit.env.DB, T + 1, 100)).map((o) => o.id);
    expect(due).not.toContain(pb.id);
    expect(due).toContain(pc.id);
    const claimB = { ...pb.ref, claimHandle: newWalletClaimHandle(), now: T + 1 };
    expect(await claimWalletOperation(jobCtxOf(b.kit), claimB)).toBe('not_claimable');
    expect(await attempts(b, pb.id)).toBe(0);
    const claimC = { ...pc.ref, claimHandle: newWalletClaimHandle(), now: T + 1 };
    expect(await claimWalletOperation(jobCtxOf(c.kit), claimC)).toBe('claimed');

    expect(await rateRow(T + 60_001)).toBeUndefined();
    const after = T + 60_001;
    for (const w of [a, b, c]) w.kit.clock.set(after);
    expect((await listDueWalletOperations(a.kit.env.DB, after, 100)).map((o) => o.id)).toContain(
      pb.id,
    );
    expect(await claimWalletOperation(jobCtxOf(b.kit), { ...claimB, now: after })).toBe('claimed');
    expect(await attempts(b, pb.id)).toBe(1);
  });

  it('never shortens an open breaker', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'solo-credential');
    const ctx = jobCtxOf(f.kit);
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    const T = nowOf(f);
    await run(
      f.kit.env.DB,
      'UPDATE wallet_provider_instances SET rate_limited_until = ? WHERE id = ?',
      [T + 500_000, p.ref.instanceId],
    );
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'rate_limited', retryable: true },
    } as never);
    expect(await until(f, p.credentialId)).toBe(T + 500_000);
  });

  it('a long hint on an upsert is refused and opens no breaker', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'hint-credential');
    const ctx = jobCtxOf(f.kit);
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    const result = {
      kind: 'failure',
      reason: 'rate_limited',
      retryable: true,
      retryAfterMs: 3_600_000,
    };
    expect(await completeWalletOperation(ctx, { ...claim, result } as never)).toBeNull();
    expect(await until(f, p.credentialId)).toBeNull();
  });

  it('a rate-limited revoke may carry a long hint and opens the breaker for it', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'revoke-credential');
    const db = f.kit.env.DB;
    await run(db, 'DROP TRIGGER IF EXISTS wallet_provider_instance_operation_snapshot_immutable');
    await run(db, "UPDATE wallet_provider_instance_operations SET kind = 'revoke' WHERE id = ?", [
      p.id,
    ]);
    const ctx = jobCtxOf(f.kit);
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    const T = nowOf(f);
    const result = {
      kind: 'failure',
      reason: 'rate_limited',
      retryable: true,
      retryAfterMs: 600_000,
      rateLimitHintMs: 600_000,
    };
    expect(await completeWalletOperation(ctx, { ...claim, result } as never)).toBe('retry');
    expect(await until(f, p.credentialId)).toBe(T + 600_000);
  });

  it('opens the breaker for a minute when the rate limit carries no hint, and logs it', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'nohint-credential');
    const ctx = jobCtxOf(f.kit);
    const warn = vi.spyOn(ctx.log, 'warn');
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    const T = nowOf(f);
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'rate_limited', retryable: true },
    } as never);
    expect(await until(f, p.credentialId)).toBe(T + 60_000);
    expect(warn).toHaveBeenCalledWith(
      'wallet.rate_breaker_open',
      expect.objectContaining({ code: 'WALLET_RATE_BREAKER_OPEN', credentialId: p.credentialId }),
    );
  });

  it('a Samsung rate limit opens no breaker', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'samsung-credential');
    const ctx = jobCtxOf(f.kit);
    const triggers = await f.kit.env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'wallet_provider_instances' AND sql LIKE '%identity is immutable%'",
    ).all<{ name: string }>();
    for (const { name } of triggers.results)
      await run(f.kit.env.DB, `DROP TRIGGER IF EXISTS ${name}`);
    await run(
      f.kit.env.DB,
      "UPDATE wallet_provider_instances SET provider = 'samsung' WHERE id = ?",
      [p.ref.instanceId],
    );
    const ref = { ...p.ref, provider: 'samsung' as const };
    const claim = { ...ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    await claimWalletOperation(ctx, claim);
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'rate_limited', retryable: true, retryAfterMs: 60_000 },
    } as never);
    expect(await until(f, p.credentialId)).toBeNull();
  });

  it('an account with no credential source logs no breaker', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'legacy-credential');
    await run(
      f.kit.env.DB,
      `UPDATE wallet_provider_accounts SET credential_source_id = NULL
      WHERE id = (SELECT account_id FROM wallet_provider_instances WHERE id = ?)`,
      [p.ref.instanceId],
    );
    const ctx = jobCtxOf(f.kit);
    const warn = vi.spyOn(ctx.log, 'warn');
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'rate_limited', retryable: true },
    } as never);
    expect(warn).not.toHaveBeenCalledWith('wallet.rate_breaker_open', expect.anything());
    expect(await until(f, p.credentialId)).toBeNull();
  });
  it('an org-scope credential breaker is reported as org, and holds back a sibling of the same org', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'org-only-credential');
    await rateLimit(f, p, 60_000);
    const row = (
      await checkWalletCredentials({ ...jobCtxOf(f.kit), clock: { now: () => nowOf(f) } })
    ).find((r) => r.id === 'wallet-rate-limit');
    expect(row).toMatchObject({
      state: 'degraded',
      detail: expect.stringContaining('its syncs resume when it clears'),
      data: { platform: 0, org: 1, credentials: 1 },
    });
  });

  it('names a personal org to a person only: the key view keeps the counts', async () => {
    const { f } = await fixture();
    const p = await pending(f, 'personal-credential');
    await rateLimit(f, p, 60_000);
    const owner = await makeUser(fixtures(f.kit.env, f.kit.clock));
    await withoutTrigger(f.kit.env.DB, 'orgs_personal_fixed', () =>
      run(f.kit.env.DB, 'UPDATE orgs SET personal_user_id = ? WHERE id = ?', [
        owner.id,
        f.kit.org.id,
      ]),
    );
    const row = (
      await checkWalletCredentials({ ...jobCtxOf(f.kit), clock: { now: () => nowOf(f) } })
    ).find((r) => r.id === 'wallet-rate-limit');
    expect(row?.data?.orgs).not.toBe('');
    expect(row?.keyView).toMatchObject({
      detail: 'Google is rate limiting an issuer; its syncs resume when it clears.',
      data: { platform: 0, org: 1, credentials: 1, orgs: '' },
    });
  });

  it('clears an expired value when the instance next finishes, never an open one', async () => {
    const { f } = await fixture();
    const { f: g } = await fixture();
    const p = await pending(f, 'clear-credential');
    const ctx = jobCtxOf(f.kit);
    const T = nowOf(f);
    await run(
      f.kit.env.DB,
      'UPDATE wallet_provider_instances SET rate_limited_until = ? WHERE id = ?',
      [T - 1, p.ref.instanceId],
    );
    const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: T };
    expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
    await completeWalletOperation(ctx, {
      ...claim,
      result: { kind: 'failure', reason: 'unavailable', retryable: true },
    } as never);
    expect(await until(f, p.credentialId)).toBeNull();

    g.kit.clock.set(T);
    const q = await pending(g, 'keep-credential');
    const ctxG = jobCtxOf(g.kit);
    const claimQ = { ...q.ref, claimHandle: newWalletClaimHandle(), now: T };
    expect(await claimWalletOperation(ctxG, claimQ)).toBe('claimed');
    await run(
      g.kit.env.DB,
      'UPDATE wallet_provider_instances SET rate_limited_until = ? WHERE id = ?',
      [T + 500_000, q.ref.instanceId],
    );
    await completeWalletOperation(ctxG, {
      ...claimQ,
      result: { kind: 'failure', reason: 'unavailable', retryable: true },
    } as never);
    expect(await until(g, q.credentialId)).toBe(T + 500_000);
  });

  it('does not hold back an org with a different issuer on the same platform credential', async () => {
    const { f: a } = await fixture();
    const { f: b } = await fixture();
    const pa = await pending(a, 'shared-credential', 'platform', 'issuer-a');
    const pb = await pending(b, 'shared-credential', 'platform', 'issuer-b');
    const T = nowOf(a);
    b.kit.clock.set(T);
    await rateLimit(a, pa, 60_000);
    for (const w of [a, b]) w.kit.clock.set(T + 1);
    const due = (await listDueWalletOperations(a.kit.env.DB, T + 1, 100)).map((o) => o.id);
    expect(due).toContain(pb.id);
    expect(due).not.toContain(pa.id);
    const claimB = { ...pb.ref, claimHandle: newWalletClaimHandle(), now: T + 1 };
    expect(await claimWalletOperation(jobCtxOf(b.kit), claimB)).toBe('claimed');
    const row = (
      await checkWalletCredentials({ ...jobCtxOf(a.kit), clock: { now: () => T + 1 } })
    ).find((r) => r.id === 'wallet-rate-limit');
    expect(row?.data).toMatchObject({ platform: 1, org: 0, credentials: 1 });
    expect(row?.detail).toContain('on the platform credential');
  });

  it('holds back the same issuer on the same credential', async () => {
    const { f: a } = await fixture();
    const { f: b } = await fixture();
    const pa = await pending(a, 'shared-credential', 'platform', 'issuer-same');
    const pb = await pending(b, 'shared-credential', 'platform', 'issuer-same');
    const T = nowOf(a);
    b.kit.clock.set(T);
    await rateLimit(a, pa, 60_000);
    b.kit.clock.set(T + 1);
    const claimB = { ...pb.ref, claimHandle: newWalletClaimHandle(), now: T + 1 };
    expect(await claimWalletOperation(jobCtxOf(b.kit), claimB)).toBe('not_claimable');
  });

  it('follows the Google hint, not the attempt count', async () => {
    const worlds: Awaited<ReturnType<typeof fixture>>[] = [];
    for (let n = 0; n < 5; n++) worlds.push(await fixture());
    const lengthAt = async (n: number, attempt: number, hint?: number) => {
      const f = worlds[n]!.f;
      const p = await pending(f, `len-credential-${n}`);
      await run(
        f.kit.env.DB,
        'UPDATE wallet_provider_instance_operations SET attempts = ? WHERE id = ?',
        [attempt - 1, p.id],
      );
      const ctx = jobCtxOf(f.kit);
      const claim = { ...p.ref, claimHandle: newWalletClaimHandle(), now: nowOf(f) };
      expect(await claimWalletOperation(ctx, claim)).toBe('claimed');
      const T = nowOf(f);
      await completeWalletOperation(ctx, {
        ...claim,
        result: {
          kind: 'failure',
          reason: 'rate_limited',
          retryable: true,
          retryAfterMs: 2 ** attempt * 1_000,
          ...(hint === undefined ? {} : { rateLimitHintMs: hint }),
        },
      } as never);
      return ((await until(f, p.credentialId)) ?? 0) - T;
    };
    expect(await lengthAt(0, 1, 90_000)).toBe(90_000);
    expect(await lengthAt(1, 5, 90_000)).toBe(90_000);
    expect(await lengthAt(2, 5)).toBe(60_000);
    expect(await lengthAt(3, 1, 5_000)).toBe(60_000);
    expect(await lengthAt(4, 2, 7_200_000)).toBe(3_600_000);
  });

  it('the breaker lookup uses the rate-limited index, not a walk of the credential', async () => {
    const { f } = await fixture();
    const plan = await f.kit.env.DB.prepare(
      `EXPLAIN QUERY PLAN SELECT 1 FROM wallet_provider_instance_operations op WHERE NOT ${breakerOpenSql('op.instance_id')}`,
    )
      .bind(0)
      .all<{ detail: string }>();
    expect(plan.results.map((r) => r.detail).join(' | ')).toMatch(
      /idx_wallet_provider_instances_rate_limited/,
    );
  });
});
