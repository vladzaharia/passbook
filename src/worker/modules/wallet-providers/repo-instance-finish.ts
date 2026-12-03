import { writePart } from '../../platform/authority-include.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { WalletOperationState, WalletProviderResult } from './instance-types.ts';
import {
  type Claim,
  PART_CURRENT,
  PART_CURRENT_OPERATION,
  PART_SCOPE,
  partScope,
  RETRY_DELAY,
  SCOPE,
  scope,
} from './repo-instance-claim-sql.ts';
import { instanceCheck } from './repo-instance-current.ts';
import { pinnedKeysetSql } from './repo-keyset-pin.ts';
import { commitWalletGrant, walletQueueGrant } from './repo-queue-grant.ts';
import { credentialOfInstance } from './repo-rate-breaker.ts';
import { MAX_REVOKE_RATE_LIMIT_MS } from './retry-limits.ts';
import { SAMSUNG_UNCONFIRMED_SERVE_MS } from './samsung-limits.ts';

/** An open breaker lasts at least this long, so a rate limit with no hint still holds back the issuer. */
const MIN_BREAKER_MS = 60_000;

/**
 * Records the result under the record grant, whatever the org's state: lineage only. `is_current` stays a value of
 * the UPDATE (a stale operation becomes `superseded`), never a refusal, so a provider response is never lost.
 */
export async function finishOperation(
  ctx: ServiceContext,
  p: Claim & {
    operationId: string;
    attempt: number;
    result: WalletProviderResult;
    raw?: { id: string; eventHash: string; payloadHash: string; envelope: Envelope };
  },
): Promise<WalletOperationState | null> {
  p = { ...p };
  const db = ctx.env.DB;
  const success = p.result.kind !== 'failure';
  const retryable = p.result.kind === 'failure' && p.result.retryable;
  const reason =
    p.result.kind === 'success'
      ? 'ok'
      : p.result.kind === 'not_issued'
        ? 'not_issued'
        : p.result.reason;
  const hintMs = p.result.kind === 'failure' ? p.result.rateLimitHintMs : undefined;
  const retryMs = p.result.kind === 'failure' ? (p.result.retryAfterMs ?? 0) : 0;
  // Shared by the operation UPDATE and the outcome INSERT, which runs first so it sees the claimed row.
  const claimedWhere = `op.id = proven.id AND op.id = ? AND op.instance_id = ? AND op.version = ? AND op.attempts = ?
      AND op.claim_hash = ? AND op.state IN ('claimed', 'uncertain')
      AND NOT EXISTS (SELECT 1 FROM wallet_provider_sync_targets target
        WHERE target.operation_id = op.id AND target.state IN ('inflight', 'uncertain'))
      AND EXISTS (SELECT 1 FROM wallet_provider_instances i WHERE ${PART_SCOPE}) AND {grant}
      ${
        p.result.kind === 'not_issued'
          ? `AND op.kind = 'revoke' AND EXISTS (
        SELECT 1 FROM wallet_provider_instances ni WHERE ni.id = op.instance_id AND ni.provider = 'samsung'
          AND NOT EXISTS (SELECT 1 FROM wallet_samsung_fetch_refs ref WHERE ref.instance_id = ni.id
            AND (ref.retired_at IS NULL OR ref.promoted_at IS NOT NULL OR ref.served_at > ? OR ref.initial_expires_at > ?)))`
          : ''
      }`;
  const claimedParams = [
    p.operationId,
    p.instanceId,
    p.version,
    p.attempt,
    p.hash,
    ...partScope(p),
    ...(p.result.kind === 'not_issued' ? [p.now - SAMSUNG_UNCONFIRMED_SERVE_MS, p.now] : []),
  ];
  const g = walletQueueGrant(ctx, 'record', p, [instanceCheck(p.instanceId)]);
  const cte = [p.instanceId, p.version, ...partScope(p)];
  if (p.raw)
    g.include(
      writePart(
        `WITH ${PART_CURRENT_OPERATION}
      INSERT INTO wallet_provider_instance_outcomes
      (id, operation_id, attempt, sequence, event_hash, payload_hash, reason_code, http_status,
       kek_version, iv, wrapped_dek, ciphertext, received_at)
    SELECT ?, op.id, op.attempts, COALESCE((SELECT MAX(sequence) + 1 FROM wallet_provider_instance_outcomes
      WHERE operation_id = op.id AND attempt = op.attempts), 1), ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM wallet_provider_instance_operations op JOIN current_operation proven ON proven.id = op.id
    WHERE proven.is_current = 1 AND ${claimedWhere}
    RETURNING id`,
        [
          ...cte,
          p.raw.id,
          p.raw.eventHash,
          p.raw.payloadHash,
          reason,
          p.result.httpStatus ?? null,
          p.raw.envelope.kekVersion,
          p.raw.envelope.iv,
          p.raw.envelope.wrappedDek,
          p.raw.envelope.ciphertext,
          p.now,
          ...claimedParams,
        ],
      ),
    );
  // Before the operation leaves `claimed`: the confirmation is only accepted for a claimed revoke.
  const confirmed = p.result.kind === 'success' ? p.result.confirmed : undefined;
  const confirms = confirmed !== undefined;
  if (confirms)
    g.include(
      writePart(
        `WITH ${PART_CURRENT_OPERATION}
      INSERT INTO wallet_google_revocation_confirmations
      (operation_id, instance_id, version, outcome, outcome_id, confirmed_at, credential_keyset_commitment)
    SELECT op.id, op.instance_id, op.version, ?, read_back.id, ?, op.credential_keyset_commitment
    FROM wallet_provider_instance_operations op JOIN current_operation proven ON proven.id = op.id
    JOIN wallet_provider_instance_outcomes read_back ON read_back.operation_id = op.id AND read_back.id = (
      SELECT last.id FROM wallet_provider_instance_outcomes last
      WHERE last.operation_id = op.id AND last.attempt = op.attempts ORDER BY last.sequence DESC LIMIT 1)
    WHERE proven.is_current = 1 AND op.kind = 'revoke' AND ${claimedWhere}
    RETURNING operation_id`,
        [...cte, confirmed ?? null, p.now, ...claimedParams],
      ),
    );
  g.include(
    writePart(
      `WITH ${PART_CURRENT_OPERATION}
      UPDATE wallet_provider_instance_operations AS op SET
      state = CASE WHEN NOT proven.is_current THEN 'superseded'
        WHEN ? = 1 THEN 'succeeded' WHEN ? = 1 AND op.attempts < 8 THEN 'retry' ELSE 'failed' END,
      next_attempt_at = CASE WHEN proven.is_current AND ? = 0 AND ? = 1 AND op.attempts < 8
        THEN ? + ${RETRY_DELAY} ELSE NULL END,
      reason_code = CASE WHEN proven.is_current THEN ? ELSE NULL END,
      http_status = CASE WHEN proven.is_current THEN ? ELSE NULL END,
      last_result_at = ?, completed_at = CASE WHEN NOT proven.is_current OR ? = 1 OR ? = 0 OR op.attempts >= 8
        THEN ? ELSE NULL END
    FROM current_operation proven
    WHERE ${claimedWhere}
    RETURNING id`,
      [
        ...cte,
        success,
        retryable,
        success,
        retryable,
        p.now,
        reason === 'rate_limited' ? MAX_REVOKE_RATE_LIMIT_MS : 300_000,
        retryMs,
        reason,
        p.result.httpStatus ?? null,
        p.now,
        success,
        retryable,
        p.now,
        ...claimedParams,
      ],
    ),
  );
  if (success)
    g.include(
      writePart(
        `UPDATE wallet_provider_instances AS i SET lifecycle = 'revoked',
      revoked_at = ?, retirement_next_attempt_at = 0, updated_at = ?
    WHERE i.id = ? AND org_id = {org} AND mode = {mode} AND i.provider = ?
    AND pass_id IN (SELECT pass.id FROM passes pass WHERE pass.org_id = {org} AND pass.mode = {mode})
    AND i.credential_keyset_commitment = ${pinnedKeysetSql}
    AND EXISTS (SELECT 1 FROM wallet_provider_instance_operations op WHERE op.id = ? AND op.kind = 'revoke'
      AND op.credential_keyset_commitment = ${pinnedKeysetSql} AND op.state = 'succeeded'
      AND op.claim_hash = ? AND op.attempts = ? AND op.last_result_at = ? AND ${PART_CURRENT}) AND {grant}`,
        [p.now, p.now, p.instanceId, p.provider, p.operationId, p.hash, p.attempt, p.now],
      ),
    );
  // Same grant as the result, so the breaker is atomic with it; every instance of the same credential and issuer reads this column.
  const breakerUntil =
    p.provider === 'google' && reason === 'rate_limited'
      ? p.now + Math.min(Math.max(hintMs ?? 0, MIN_BREAKER_MS), MAX_REVOKE_RATE_LIMIT_MS)
      : null;
  if (breakerUntil !== null)
    g.include(
      writePart(
        `UPDATE wallet_provider_instances AS i SET rate_limited_until = MAX(COALESCE(i.rate_limited_until, 0), ?)
    WHERE i.id = ? AND org_id = {org} AND mode = {mode} AND i.provider = 'google'
    AND pass_id IN (SELECT pass.id FROM passes pass WHERE pass.org_id = {org} AND pass.mode = {mode})
    AND i.credential_keyset_commitment = ${pinnedKeysetSql}
    AND EXISTS (SELECT 1 FROM wallet_provider_instance_operations op WHERE op.id = ? AND op.state IN ('retry', 'failed')
      AND op.reason_code = 'rate_limited' AND op.claim_hash = ? AND op.attempts = ? AND op.last_result_at = ?
      AND ${PART_CURRENT}) AND {grant}`,
        [breakerUntil, p.instanceId, p.operationId, p.hash, p.attempt, p.now],
      ),
    );
  // An expired value is dropped when this instance finishes an operation; an open one is never touched.
  else if (p.provider === 'google')
    g.include(
      writePart(
        `UPDATE wallet_provider_instances AS i SET rate_limited_until = NULL
    WHERE i.id = ? AND org_id = {org} AND mode = {mode} AND i.provider = 'google' AND i.rate_limited_until <= ?
    AND pass_id IN (SELECT pass.id FROM passes pass WHERE pass.org_id = {org} AND pass.mode = {mode})
    AND i.credential_keyset_commitment = ${pinnedKeysetSql}
    AND EXISTS (SELECT 1 FROM wallet_provider_instance_operations op WHERE op.id = ?
      AND op.claim_hash = ? AND op.attempts = ? AND op.last_result_at = ? AND ${PART_CURRENT}) AND {grant}`,
        [p.instanceId, p.now, p.operationId, p.hash, p.attempt, p.now],
      ),
    );
  const committed = await commitWalletGrant(g);
  if (!('results' in committed)) return null;
  if (committed.results[(p.raw ? 1 : 0) + (confirms ? 1 : 0)]?.results.length !== 1) return null;
  const stored = await first<{ state: WalletOperationState; kind: string }>(
    db,
    `SELECT op.state, op.kind FROM wallet_provider_instance_operations op
    JOIN wallet_provider_instances i ON i.id = op.instance_id WHERE ${SCOPE}
      AND op.id = ? AND op.version = ? AND op.attempts = ? AND op.claim_hash = ?`,
    [...scope(p), p.operationId, p.version, p.attempt, p.hash],
  );
  if (breakerUntil !== null) {
    const credential = await credentialOfInstance(db, p.instanceId);
    if (credential)
      ctx.log.warn('wallet.rate_breaker_open', {
        code: 'WALLET_RATE_BREAKER_OPEN',
        credentialId: credential.id,
        scope: credential.scope,
      });
  }
  if (stored?.state === 'failed' && stored.kind === 'revoke')
    ctx.log.error('wallet.revoke_failed', {
      code: 'WALLET_REVOKE_STRANDED',
      orgId: p.orgId,
      provider: p.provider,
      reason,
    });
  return stored?.state ?? null;
}
