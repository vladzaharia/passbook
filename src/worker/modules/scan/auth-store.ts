import { SCANNER_TOKEN, type ScannerAuth, type ScannerStore } from '../../platform/auth.ts';
import { type Clock, systemClock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { safeEqual, sha256Hex } from '../../platform/ids.ts';
import { cacheEvict, cacheGet, cachePut, markServed } from './guard-cache.ts';
import { DEVICE_IDLE_MS, DEVICE_MAX_MS, type ScannerRow, touchScanner } from './repo-device.ts';
import { type GuardReads, keepGuardReads, readGuard } from './repo-guard.ts';
import { readRevokedReason } from './repo-revoked-reason.ts';

export const TOUCH_EVERY_MS = 60_000;
export { DEVICE_IDLE_MS };

/** The row `resolve` already read, so the guard does not read it again. */
const resolvedRows = new WeakMap<ScannerAuth, ScannerRow>();
export const resolvedRowOf = (auth: ScannerAuth): ScannerRow | undefined => resolvedRows.get(auth);

/** A hit's reads with the per-request fields (staff binding and row) read afresh: the guard uses these. */
export function replaceResolved(auth: ScannerAuth, reads: GuardReads): void {
  resolvedRows.set(auth, reads.scanner);
  keepGuardReads(auth, reads);
}

/**
 * The guard's expiry. A terminal ends at `expires_at`. A device ends when idle past the window (each request
 * slides it) or at an explicit `expires_at` (retention, revoke); the one it is paired with, a default, does not count.
 */
export function scannerExpired(row: ScannerRow, now: number): boolean {
  if (row.kind === 'terminal') return row.expiresAt !== null && row.expiresAt <= now;
  const expiry = row.expiresAt;
  if (expiry !== null && expiry <= now && expiry !== (row.pairedAt ?? Number.NaN) + DEVICE_MAX_MS)
    return true;
  return (row.lastSeenAt ?? row.pairedAt ?? now) + DEVICE_IDLE_MS <= now;
}

/** The refusals for a scanner that was removed or has lapsed. */
export async function assertScannerUsable(
  db: D1Database,
  row: ScannerRow,
  now: number,
): Promise<void> {
  // The reason is read only here, on the refusal: a revoked scanner is never served from the cache.
  if (row.revokedAt !== null)
    throw new UnauthenticatedError('This scanner was removed.', 'SCANNER_REVOKED', {
      reason: (await readRevokedReason(db, row.id)) === 'unpaired' ? 'unpaired' : 'removed',
      deviceId: row.id,
      orgId: row.orgId,
    });
  if (scannerExpired(row, now))
    throw new UnauthenticatedError('This scanner needs to be paired again.', 'SCANNER_EXPIRED');
}

/**
 * Resolves a presented scanner token: by prefix (with the guard's other reads, `repo-guard.ts`), then a constant-time hash compare. A hit serves the
 * guard's reads from `guard-cache.ts`; the guard revalidates them per request (`guard-cache-hit.ts`). Revoking keeps the token columns and sets `revoked_at`;
 * that is how a removed device hears SCANNER_REVOKED instead of being unknown.
 */
export function createScannerStore(env: AppEnv, clock: Clock = systemClock): ScannerStore {
  return {
    async resolve(token, transport, meta): Promise<ScannerAuth | null> {
      if (!SCANNER_TOKEN.test(token)) return null;
      const now = clock.now();
      const hash = await sha256Hex(token);
      // An upload is not a contact and its floor reads the contact stamps: it always reads afresh. So does a guard re-run.
      // Only the guard passes `meta` and revalidates a hit (`guard-cache-hit.ts`); a bare resolve is no request, so it never trusts the cache.
      let cached = !meta || meta.contact === false || meta.fresh ? undefined : cacheGet(hash, now);
      if (cached && scannerExpired(cached.reads.scanner, now)) {
        cacheEvict(hash);
        cached = undefined;
      }
      // The guard's whole read rides on this one: nothing in it is used unless the hash matches.
      const reads = cached?.reads ?? (await readGuard(env.DB, 'token_prefix', token.slice(4, 12)));
      const row = reads?.scanner;
      if (!reads || !row?.tokenHash || !(await safeEqual(hash, row.tokenHash))) return null;
      if (transport === 'bearer' ? row.kind !== 'terminal' : row.kind === 'terminal') return null;
      await assertScannerUsable(env.DB, row, now);
      const contact = meta?.contact !== false;
      if (
        !cached &&
        (row.lastSeenAt === null ||
          row.lastSeenAt <= now - TOUCH_EVERY_MS ||
          (contact && (row.contactAt === null || row.contactAt <= now - TOUCH_EVERY_MS)))
      )
        await touchScanner(env.DB, row.id, now, meta?.ipPrefix ?? null, TOUCH_EVERY_MS, contact);
      const auth: ScannerAuth = {
        kind: 'scanner',
        scannerId: row.id,
        orgId: row.orgId,
        mode: row.mode,
        transport,
        csrfSecret: transport === 'cookie' ? row.csrfSecret : null,
        scannerKind: row.kind,
        deviceRole: row.deviceRole,
      };
      resolvedRows.set(auth, row);
      keepGuardReads(auth, reads);
      if (meta?.contact !== false)
        markServed(auth, { hash, hit: !!cached, entry: cached ?? cachePut(hash, reads, now) });
      return auth;
    },
  };
}
