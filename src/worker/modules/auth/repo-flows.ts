import { first, run } from '../../platform/db.ts';

type Db = D1Database;

export interface FlowRow {
  nonce: string;
  code_verifier: string;
  redirect_path: string | null;
  /** 1: this flow already restarted once with prompt=login because the first came back without a passkey. */
  retried: number;
  /** When a step-up flow started (ms); null for an ordinary sign-in. */
  step_up_started_at: number | null;
  /** The user signed in when a step-up started; null for a sign-in or a step-up with no session. */
  step_up_user_id: string | null;
  /** How that session was made (`oidc`, `magic_link`, ...). */
  step_up_amr: string | null;
  /** The native app flow this round trip belongs to; null for a web sign-in. */
  native_id: string | null;
}

export async function insertFlow(
  db: Db,
  flow: {
    stateHash: string;
    nonce: string;
    verifier: string;
    redirectPath: string | null;
    bindingHash: string;
    expiresAt: number;
    retried?: boolean;
    stepUpStartedAt?: number;
    stepUpUserId?: string;
    stepUpAmr?: string;
    nativeId?: string;
  },
): Promise<void> {
  await run(
    db,
    `INSERT INTO oidc_flows (state_hash, nonce, code_verifier, redirect_path, browser_binding_hash, expires_at, retried, step_up_started_at, step_up_user_id, step_up_amr, native_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      flow.stateHash,
      flow.nonce,
      flow.verifier,
      flow.redirectPath,
      flow.bindingHash,
      flow.expiresAt,
      flow.retried ? 1 : 0,
      flow.stepUpStartedAt ?? null,
      flow.stepUpUserId ?? null,
      flow.stepUpAmr ?? null,
      flow.nativeId ?? null,
    ],
  );
}

/** Single use: the row is gone once returned. A wrong browser binding consumes nothing. */
export const consumeFlow = (db: Db, stateHash: string, bindingHash: string, now: number) =>
  first<FlowRow>(
    db,
    `DELETE FROM oidc_flows WHERE state_hash = ? AND browser_binding_hash = ? AND expires_at > ?
     RETURNING nonce, code_verifier, redirect_path, retried, step_up_started_at, step_up_user_id, step_up_amr, native_id`,
    [stateHash, bindingHash, now],
  );
