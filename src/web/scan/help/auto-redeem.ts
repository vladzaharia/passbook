import type { ScanHelpRaise, ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';

export type Redeemed = Awaited<ReturnType<ScanApi['act']>>;
export type RedeemResult =
  | { redeemed: Redeemed }
  /** The grant lapsed, or the server refused it: "Expired. Ask again or enter PIN." */
  | { lapsed: true }
  | { failed: unknown };

export interface RedeemDeps {
  api: Pick<ScanApi, 'act' | 'undo'>;
  now(): number;
  newKey(): string;
  onResult(id: string, result: RedeemResult): void;
}

/**
 * Redeems an approved request: the held act or undo is sent again with `approval: {requestId}`
 * (SDA §6). One flight per request. A dropped connection keeps the hold, so the next read of the
 * request retries while the grant lasts; a lapsed or refused grant ends it.
 */
export function createRedeemer(d: RedeemDeps) {
  const held = new Map<string, Pick<ScanHelpRaise, 'act' | 'undo'>>();
  const flying = new Set<string>();

  async function redeem(request: ScanHelpRequest, what: Pick<ScanHelpRaise, 'act' | 'undo'>) {
    const approval = { requestId: request.id };
    try {
      const outcome = what.act
        ? await d.api.act({ ...what.act, approval })
        : await d.api.undo(what.undo?.scanId ?? '', { idempotencyKey: d.newKey(), approval });
      held.delete(request.id);
      d.onResult(request.id, { redeemed: outcome });
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      if (status === 0 || status === undefined) return; // offline: try again on the next read
      held.delete(request.id);
      d.onResult(
        request.id,
        status === 409 || status === 410 ? { lapsed: true } : { failed: error },
      );
    }
  }

  return {
    hold(id: string, what: Pick<ScanHelpRaise, 'act' | 'undo'>) {
      if (what.act || what.undo) held.set(id, what);
    },
    holds: (id: string) => held.has(id),
    /** Call on every read of the requester's own request. */
    async consider(request: ScanHelpRequest): Promise<void> {
      const what = held.get(request.id);
      if (!what || flying.has(request.id)) return;
      if (request.state === 'approved') {
        if (request.grantExpiresAt !== null && request.grantExpiresAt <= d.now()) {
          held.delete(request.id);
          d.onResult(request.id, { lapsed: true });
          return;
        }
        flying.add(request.id);
        try {
          await redeem(request, what);
        } finally {
          flying.delete(request.id);
        }
      } else if (['denied', 'handled', 'cancelled', 'expired', 'used'].includes(request.state)) {
        held.delete(request.id);
      }
    },
  };
}
