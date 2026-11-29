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

type Held = Pick<ScanHelpRaise, 'act' | 'undo'> & { key: string };

/**
 * Redeems an approved request: the held act or undo is sent again with `approval: {requestId}`
 * (SDA §6). One flight per request. A dropped connection keeps the hold, so the next read of the
 * request retries while the grant lasts; a lapsed or refused grant ends it.
 */
export function createRedeemer(d: RedeemDeps) {
  /**
   * Holds live in memory only, never in browser storage: they carry pass data. A reload drops
   * them, and the device's approved request is then not redeemed.
   */
  const held = new Map<string, Held>();
  const flying = new Set<string>();

  async function redeem(request: ScanHelpRequest, what: Held) {
    const approval = { requestId: request.id };
    try {
      const outcome = what.act
        ? await d.api.act({ ...what.act, approval })
        : await d.api.undo(what.undo?.scanId ?? '', { idempotencyKey: what.key, approval });
      held.delete(request.id);
      d.onResult(request.id, { redeemed: outcome });
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      // Only a dropped connection is offline. A schema or programming error ends the redeem.
      if (status === 0) return;
      held.delete(request.id);
      if (status !== 409 && status !== 410)
        // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
        console.error('help.redeem_failed', { id: request.id, status });
      d.onResult(
        request.id,
        status === 409 || status === 410 ? { lapsed: true } : { failed: error },
      );
    }
  }

  return {
    hold(id: string, what: Pick<ScanHelpRaise, 'act' | 'undo'>) {
      // The undo key is made once, so a retry after a lost response replays the same request.
      if (what.act || what.undo) held.set(id, { act: what.act, undo: what.undo, key: d.newKey() });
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
