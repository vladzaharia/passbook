import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { setupSamsungCallbacks } from './callbacks-test-fixtures.ts';
import { claimWalletOperation, newWalletClaimHandle } from './instance.ts';
import {
  beginSamsungSyncTarget,
  ensureSamsungSyncTargets,
  finishSamsungSyncTarget,
  listSamsungSyncTargets,
  requeueFailedSamsungTargets,
  samsungSentState,
  samsungSyncCountryHints,
} from './repo-sync-targets.ts';
import { walletJobCtx } from './wallet-job-ctx-test-fixtures.ts';

async function withoutTrigger(
  db: D1Database,
  name:
    | 'credential_ref_keyset_no_update'
    | 'wallet_samsung_ref_keyset_immutable'
    | 'wallet_provider_operation_keyset_immutable'
    | 'wallet_provider_instance_keyset_immutable'
    | 'wallet_provider_instances_identity_immutable',
  action: () => Promise<void>,
): Promise<void> {
  const trigger = await first<{ sql: string }>(
    db,
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [name],
  );
  if (!trigger?.sql) throw new Error(`Missing trigger ${name}`);
  await run(db, `DROP TRIGGER ${name}`);
  try {
    await action();
  } finally {
    await run(db, trigger.sql);
  }
}

describe('Samsung sync target keyset authority', () => {
  it('pins hints, claims, outcomes and settlement to the pinned operation and reference keyset', async () => {
    const t = await setupSamsungCallbacks();
    const db = t.kit.env.DB;
    const now = t.kit.clock.now();
    const commitment = await requireCredentialRefKeyset(db, t.kit.env);
    const other = commitment === 'a'.repeat(64) ? 'b'.repeat(64) : 'a'.repeat(64);
    const instance = {
      instanceId: t.operation.instanceId,
      orgId: t.operation.orgId,
      mode: t.operation.mode,
    };
    const claim = {
      ...instance,
      provider: 'samsung' as const,
      version: t.operation.version,
      claimHandle: newWalletClaimHandle(),
      now,
    };
    for (const country of ['GB', 'US'])
      await run(
        db,
        'INSERT INTO wallet_samsung_country_hints (ref_id, country_code, received_at) VALUES (?, ?, ?)',
        [t.referenceId, country, now],
      );

    expect(await samsungSyncCountryHints(t.kit.ctx, instance)).toEqual(['GB', 'US']);
    expect(await claimWalletOperation(walletJobCtx(db), claim)).toBe('claimed');
    await withoutTrigger(db, 'wallet_samsung_ref_keyset_immutable', async () => {
      try {
        for (const value of [null, other]) {
          await run(
            db,
            'UPDATE wallet_samsung_fetch_refs SET credential_keyset_commitment = ? WHERE id = ?',
            [value, t.referenceId],
          );
          expect(await samsungSyncCountryHints(t.kit.ctx, instance)).toEqual([]);
          await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
          expect(await listSamsungSyncTargets(t.kit.ctx, claim)).toEqual([]);
        }
      } finally {
        await run(
          db,
          'UPDATE wallet_samsung_fetch_refs SET credential_keyset_commitment = ? WHERE id = ?',
          [commitment, t.referenceId],
        );
      }
    });
    await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
    expect(
      (await listSamsungSyncTargets(t.kit.ctx, claim)).map((target) => target.countryCode),
    ).toEqual(['GB', 'US']);
    expect(await beginSamsungSyncTarget(t.kit.ctx, claim, 'GB')).toBe(1);
    await run(
      db,
      'INSERT INTO wallet_samsung_country_hints (ref_id, country_code, received_at) VALUES (?, ?, ?)',
      [t.referenceId, 'FR', now],
    );

    await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
    expect(
      (await listSamsungSyncTargets(t.kit.ctx, claim)).map((target) => target.countryCode),
    ).toEqual(['FR', 'GB', 'US']);
    // Mixed recorded states (a market added between two sends): the one that deletes wins, so a tombstone is kept.
    await run(
      db,
      "UPDATE wallet_provider_sync_targets SET sent_state = CASE country_code WHEN 'US' THEN 'DELETED' ELSE 'CANCELED' END WHERE operation_id = ?",
      [t.operation.id],
    );
    expect(await samsungSentState(db, t.operation.instanceId, t.operation.version)).toBe('DELETED');
    await run(
      db,
      'INSERT INTO wallet_samsung_country_hints (ref_id, country_code, received_at) VALUES (?, ?, ?)',
      [t.referenceId, 'DE', now],
    );

    for (const [trigger, table, id] of [
      [
        'wallet_provider_operation_keyset_immutable',
        'wallet_provider_instance_operations',
        t.operation.id,
      ],
      [
        'wallet_provider_instance_keyset_immutable',
        'wallet_provider_instances',
        t.operation.instanceId,
      ],
    ] as const) {
      await withoutTrigger(db, trigger, async () => {
        try {
          for (const value of [null, other]) {
            await run(db, `UPDATE ${table} SET credential_keyset_commitment = ? WHERE id = ?`, [
              value,
              id,
            ]);
            expect(await samsungSyncCountryHints(t.kit.ctx, instance)).toEqual([]);
            await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
            expect(
              await first(
                db,
                'SELECT COUNT(*) AS count FROM wallet_provider_sync_targets WHERE operation_id = ?',
                [t.operation.id],
              ),
            ).toEqual({ count: 3 });
            expect(await listSamsungSyncTargets(t.kit.ctx, claim)).toEqual([]);
            expect(await beginSamsungSyncTarget(t.kit.ctx, claim, 'US')).toBeNull();
            expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'GB', { kind: 'success' })).toBe(
              false,
            );
          }
        } finally {
          await run(db, `UPDATE ${table} SET credential_keyset_commitment = ? WHERE id = ?`, [
            commitment,
            id,
          ]);
        }
      });
    }
    await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
    expect(
      (await listSamsungSyncTargets(t.kit.ctx, claim)).map((target) => target.countryCode),
    ).toEqual(['DE', 'FR', 'GB', 'US']);
    expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'GB', { kind: 'success' })).toBe(true);
    expect(await beginSamsungSyncTarget(t.kit.ctx, claim, 'US')).toBe(1);
  });
});

describe('requeueFailedSamsungTargets', () => {
  it('requeues only transient failures with attempts left, and reports how many', async () => {
    const t = await setupSamsungCallbacks();
    const db = t.kit.env.DB;
    const now = t.kit.clock.now();
    const claim = {
      instanceId: t.operation.instanceId,
      orgId: t.operation.orgId,
      mode: t.operation.mode,
      provider: 'samsung' as const,
      version: t.operation.version,
      claimHandle: newWalletClaimHandle(),
      now,
    };
    for (const country of ['GB', 'US', 'FR'])
      await run(
        db,
        'INSERT INTO wallet_samsung_country_hints (ref_id, country_code, received_at) VALUES (?, ?, ?)',
        [t.referenceId, country, now],
      );
    expect(await claimWalletOperation(walletJobCtx(db), claim)).toBe('claimed');
    await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
    for (const country of ['FR', 'GB', 'US'])
      expect(await beginSamsungSyncTarget(t.kit.ctx, claim, country)).toBe(1);
    const failed = (reason: 'unavailable' | 'rejected' | 'provider_error') => ({
      kind: 'failure' as const,
      reason,
      retryAt: null,
    });
    expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'FR', failed('unavailable'))).toBe(true);
    expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'GB', failed('provider_error'))).toBe(
      true,
    );
    expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'US', failed('unavailable'))).toBe(true);
    // US used up its attempts: a send would be refused, so it must stay failed.
    await run(db, "UPDATE wallet_provider_sync_targets SET attempts = 3 WHERE country_code = 'US'");

    // An expired claim requeues nothing.
    await run(
      db,
      'UPDATE wallet_provider_instance_operations SET claim_expires_at = ? WHERE id = ?',
      [now - 1, t.operation.id],
    );
    expect(await requeueFailedSamsungTargets(t.kit.ctx, claim, now + 60_000, 3)).toBe(0);
    await run(
      db,
      'UPDATE wallet_provider_instance_operations SET claim_expires_at = ? WHERE id = ?',
      [now + 60_000, t.operation.id],
    );

    expect(await requeueFailedSamsungTargets(t.kit.ctx, claim, now + 60_000, 3)).toBe(1);
    const states = Object.fromEntries(
      (await listSamsungSyncTargets(t.kit.ctx, claim)).map((x) => [x.countryCode, x.state]),
    );
    expect(states).toEqual({ FR: 'retry', GB: 'failed', US: 'failed' });
    expect(await requeueFailedSamsungTargets(t.kit.ctx, claim, now + 60_000, 3)).toBe(0);
  });
});

describe('Samsung sync targets are bound to a Samsung instance', () => {
  it('refuses begin, finish and requeue when the instance is not Samsung', async () => {
    const t = await setupSamsungCallbacks();
    const db = t.kit.env.DB;
    const now = t.kit.clock.now();
    const claim = {
      instanceId: t.operation.instanceId,
      orgId: t.operation.orgId,
      mode: t.operation.mode,
      provider: 'samsung' as const,
      version: t.operation.version,
      claimHandle: newWalletClaimHandle(),
      now,
    };
    await run(
      db,
      'INSERT INTO wallet_samsung_country_hints (ref_id, country_code, received_at) VALUES (?, ?, ?)',
      [t.referenceId, 'GB', now],
    );
    expect(await claimWalletOperation(walletJobCtx(db), claim)).toBe('claimed');
    await ensureSamsungSyncTargets(t.kit.ctx, claim, 'UPDATED');
    expect(await beginSamsungSyncTarget(t.kit.ctx, claim, 'GB')).toBe(1);
    await run(
      db,
      "UPDATE wallet_provider_sync_targets SET state = 'failed', reason_code = 'unavailable' WHERE country_code = 'GB'",
    );
    await withoutTrigger(db, 'wallet_provider_instances_identity_immutable', async () => {
      await run(db, "UPDATE wallet_provider_instances SET provider = 'google' WHERE id = ?", [
        claim.instanceId,
      ]);
    });
    expect(await beginSamsungSyncTarget(t.kit.ctx, claim, 'GB')).toBeNull();
    expect(await finishSamsungSyncTarget(t.kit.ctx, claim, 'GB', { kind: 'success' })).toBe(false);
    expect(await requeueFailedSamsungTargets(t.kit.ctx, claim, now + 60_000, 3)).toBe(0);
  });
});
