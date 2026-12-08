import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { isKioskRole, isScreenRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { modeFromRequest } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { csrfGuard } from '../../platform/csrf.ts';
import {
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { withKioskRefusal } from '../kiosk/network-refusal.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import {
  adminActor,
  captureScanTenantAuthority,
  denyInvalidScannerScope,
  type ScanActor,
  scannerActor,
  scanScannerCsrfProof,
  tenantScanRole,
  withRole,
} from './actor.ts';
import { managedAdminActor } from './admin-setup.ts';
import { assertScannerUsable, replaceResolved, resolvedRowOf } from './auth-store.ts';
import { captureScanEpochs } from './authority-checks.ts';
import { snapshotCredentialEnv } from './credential-input.ts';
import { admit } from './guard-admit.ts';
import { keyActor } from './guard-api-key.ts';
import { cacheEvict, servedOf } from './guard-cache.ts';
import { revalidateHit } from './guard-cache-hit.ts';
import { type Credential, credentialOf, type GuardOptions } from './guard-credential.ts';
import { assertDeviceRole, type KioskGate, kioskGate, kioskRole } from './guard-kiosk.ts';
import { pinResetExempt, pinResetRequired } from './guard-pin-reset.ts';
import { guardWithStaleFence, registerGuardRedo } from './guard-retry.ts';
import { rowMatchesAuth } from './guard-row.ts';
import { screenGate } from './guard-screen.ts';
import { assertDeviceAdmits } from './guard-session-admits.ts';
import { getScanner, scannerEpochsOf } from './repo-device.ts';
import { unbindStaff } from './repo-device-staff.ts';
import { renewLinkBinding } from './repo-device-staff-link.ts';
import { type GuardReads, scannerGuardReads, scannerScopeFrom } from './repo-guard.ts';
import { readScannerScope } from './repo-scope.ts';
import type { ScanStaffRow } from './repo-staff.ts';
import { loadWatchCover } from './repo-watch-cover.ts';
import { bindScanningSession } from './scanning-workspace.ts';
import {
  captureObservedScanningSession,
  restoreObservedScanningSession,
} from './scanning-workspace-observation.ts';
import { rawScopeOf, resolveAdminScope } from './scope.ts';
import { bindingExpired, boundStaff, markGuestRoute, nextStamping } from './staff-binding.ts';

const ownBudget = (namespace: 'draft' | 'image' | undefined, id: string) =>
  namespace === 'draft'
    ? { limiter: 'RL_SCAN_DRAFT' as const, key: `d:${id}` }
    : namespace === 'image'
      ? { limiter: 'RL_SCAN_IMAGE' as const, key: `i:${id}` }
      : undefined;

export type { ScanActor } from './actor.ts';
export type { GuardOptions } from './guard-credential.ts';

declare module 'hono' {
  interface ContextVariableMap {
    scanActor: ScanActor;
  }
}

export function scanActorOf(c: Context<AppBindings>): ScanActor {
  const actor = c.get('scanActor');
  if (!actor) throw unauthenticated();
  return actor;
}

const unauthenticated = () =>
  new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');

/**
 * Every scan route's guard, in SA 2.5 order: credential, org active, rate limits, device role,
 * staff binding. Leaves a normalized `ScanActor` on the context. A scanner's rows are read once
 * the checks that need no rows have passed: the scanner row comes from the store's own read, and
 * the event, templates and staff share one batch.
 */
export const requireScanActor = (o: GuardOptions = {}) => withKioskRefusal(scanGuard(o));
function scanGuard(options: GuardOptions): MiddlewareHandler<AppBindings> {
  return createMiddleware(async (c, next) => {
    await guardWithStaleFence(c, () => establishActor(c, options));
    // Establishing is read-only (a redo re-runs it); the step-up idle stamp is written here, on hits and misses alike.
    await nextStamping(
      c,
      next,
      serviceContext(c),
      scanActorOf(c).scanner ?? null,
      options.keepIdle,
    );
  });
}

/** A refused guard evicts its cache entry, so the next request reads afresh. */
async function establishActor(
  c: Context<AppBindings>,
  options: GuardOptions,
  rerun = false,
): Promise<void> {
  const served: { hash?: string } = {};
  try {
    await establish(c, options, served, rerun);
  } catch (error) {
    if (served.hash) cacheEvict(served.hash);
    throw error;
  }
}

async function establish(
  c: Context<AppBindings>,
  options: GuardOptions,
  served: { hash?: string },
  rerun: boolean,
): Promise<void> {
  {
    const context = serviceContext(c);
    const ctx = { ...context, env: snapshotCredentialEnv(context.env) };
    const original = await credentialOf(c, rerun);
    const key = 'scanner' in original ? original.key : undefined;
    const scannerAuth = 'scanner' in original ? original.scanner : undefined;
    // A re-run never reads the cache again, so a second mismatch cannot recurse.
    const cached = scannerAuth && !key && !rerun ? servedOf(scannerAuth) : undefined;
    let freshReads: GuardReads | null | undefined;
    if (cached) {
      served.hash = cached.hash;
      c.var.timing?.cache(cached.hit ? 'hit' : 'miss');
      if (cached.hit) {
        freshReads = await revalidateHit(ctx.env.DB, cached.hash, cached.entry, options);
        // Diverged: the entry is evicted and the guard runs again as a miss, which re-resolves by token.
        // That is the request's one re-run, so no redo is registered for it.
        if (!freshReads) return establishActor(c, options, true);
        registerGuardRedo(c, () => {
          cacheEvict(cached.hash);
          return establishActor(c, options, true);
        });
        await assertScannerUsable(ctx.env.DB, freshReads.scanner, ctx.clock.now());
        if (scannerAuth && freshReads !== cached.entry.reads) {
          replaceResolved(scannerAuth, freshReads);
          // The proof and the CSRF check use the row's secret as of this request, never the entry's.
          if (scannerAuth.transport === 'cookie')
            scannerAuth.csrfSecret = freshReads.scanner.csrfSecret;
        }
      }
    }
    const storeRow =
      'scanner' in original ? (key?.row ?? resolvedRowOf(original.scanner)) : undefined;
    const resolvedRow = storeRow ? { ...storeRow, csrfSecret: null } : undefined;
    const credential: Credential =
      'scanner' in original
        ? { scanner: { ...original.scanner } }
        : { admin: { ...original.admin, roles: [...original.admin.roles] } };
    // One batch for a scanner credential: the store read it with the token, or read here for a key.
    // A key's batch waits for `admit`, so a call the limits or CSRF refuse costs no read.
    let reads =
      'scanner' in original && !key?.row
        ? await scannerGuardReads(ctx.env.DB, original.scanner)
        : undefined;
    let pendingStaff: ScanStaffRow | null = null;
    let gate: KioskGate | null = null;
    let scannerEpochs: { credential: number; config: number } | undefined;
    const rawScope = await rawScopeOf(c);
    if ('scanner' in credential) {
      const auth = credential.scanner;
      await csrfGuard(c, auth);
      if (rawScope !== undefined)
        throw new ValidationError(
          'A scanner cannot choose what it scans.',
          [],
          'SCAN_SCOPE_NOT_ALLOWED',
        );
      // A key's calls count apart from the terminal's own, so a key cannot lock the physical till out.
      await admit(
        c,
        auth.orgId,
        key ? `k:${key.keyId}:s:${auth.scannerId}` : `s:${auth.scannerId}`,
        ownBudget(options.rateNamespace, auth.scannerId),
        key?.row
          ? async () => {
              reads = await scannerGuardReads(ctx.env.DB, auth, key.row);
              return reads?.scanner.orgId === auth.orgId ? reads.orgActive : undefined;
            }
          : reads?.scanner.orgId === auth.orgId
            ? reads.orgActive
            : undefined,
      );
      assertDeviceRole(c, auth, options);
      const row = resolvedRow ?? (await getScanner(ctx.env.DB, auth.scannerId));
      if (!row || !rowMatchesAuth(row, auth)) throw unauthenticated();
      if (isKioskRole(auth.deviceRole)) {
        gate = await kioskGate(c, ctx, auth, row, reads?.pausedAt);
      } else if (isScreenRole(auth.deviceRole)) screenGate(c, ctx, auth, row);
      const epochRow = storeRow ?? row;
      scannerEpochs = scannerEpochsOf(epochRow);
      const terminal = auth.transport === 'bearer';
      const csrfSecret = terminal ? null : auth.csrfSecret;
      if (!terminal && !csrfSecret) throw unauthenticated();
      const scanner = { ...row, csrfSecret: null };
      // A staff-link binding lasts as long as its link and device: the clock never ends it.
      if (!terminal && bindingExpired(scanner, ctx.clock.now()))
        await renewLinkBinding(ctx, scanner);
      const staffId =
        !terminal && scanner.staffId && !bindingExpired(scanner, ctx.clock.now())
          ? scanner.staffId
          : null;
      const scope = reads
        ? scannerScopeFrom(reads, staffId)
        : await readScannerScope(ctx.env.DB, scanner, staffId);
      const actor = scannerActor(ctx, scanner, auth.mode, auth.transport, scope);
      actor.scannerCsrfProof = csrfSecret
        ? await scanScannerCsrfProof(ctx.env, scanner.id, csrfSecret)
        : null;
      pendingStaff = scope.staff;
      if (key) keyActor(actor, key);
      c.set('auth', auth);
      withRole(actor, null);
      c.set('scanActor', actor);
    } else {
      const session = credential.admin;
      await csrfGuard(c, session);
      const setupId =
        rawScope && typeof rawScope === 'object' && 'setupId' in rawScope
          ? (rawScope as { setupId?: string }).setupId
          : undefined;
      // Rate limit and membership come before any id is read: a non-member learns nothing.
      if (!options.rateNamespace) await enforceRateLimit(c.env, 'RL_SCAN', `a:${session.userId}`);
      const claimedOrg =
        rawScope && typeof rawScope === 'object' && 'orgId' in rawScope
          ? (rawScope as { orgId?: unknown }).orgId
          : undefined;
      if (
        typeof claimedOrg === 'string' &&
        !(await getOrgAccess(ctx, orgActorOf(session), claimedOrg))
      )
        throw new ForbiddenError();
      const managedRow = setupId ? await getScanner(ctx.env.DB, setupId) : null;
      if (managedRow && managedRow.orgId !== claimedOrg) throw new NotFoundError();
      if (managedRow) scannerEpochs = scannerEpochsOf(managedRow);
      const mode = managedRow?.mode ?? modeFromRequest(c);
      const scope = await resolveAdminScope(c, rawScope, mode);
      const sessionAuth = { ...session, mode };
      const authority = await tenantAuthorityOf(
        ctx,
        sessionAuth,
        scope.orgId,
        options.capability ?? 'scanning:manage',
      );
      if (authority.kind !== 'session') throw new ForbiddenError();
      const role = tenantScanRole(authority);
      if (!role) throw new ForbiddenError();
      const actor = setupId
        ? await managedAdminActor(ctx, session, mode, scope.orgId, setupId)
        : adminActor(session, mode, scope);
      if (!setupId && scope.event && scope.templateIds.length === 0) {
        actor.adminEventTemplates = true;
        actor.templateIds = scope.eventTemplateIds;
      }
      c.set('auth', sessionAuth);
      actor.platformSessionId = session.sessionId;
      actor.authTime = session.authTime ?? null;
      actor.amr = session.amr;
      actor.role = role;
      actor.tenantAuthority = await captureScanTenantAuthority(ctx, session, authority);
      await admit(c, actor.orgId, actor.actorKey, ownBudget(options.rateNamespace, session.userId));
      if (
        actor.scanner &&
        !isStaffDeviceRole(actor.scanner.deviceRole) &&
        !options.screens &&
        !options.help
      )
        throw new ForbiddenError('This device is a screen.', 'SCREEN_ONLY');
      c.set('scanActor', actor);
    }
    const actor = scanActorOf(c);
    await bindScanningSession(ctx, actor, reads);
    const cover = await loadWatchCover(ctx.env.DB, actor);
    if (cover) actor.watchCover = cover;
    denyInvalidScannerScope(actor);
    // After the linked workspace's policy applies: the device's own settings may be stale.
    if (cached && actor.principal === 'scanner')
      cached.entry.staffSignIn = actor.settings.staffSignIn;
    if (actor.principal === 'scanner') {
      const scanner = actor.scanner;
      if (scanner) {
        const boundBefore = scanner.staffId;
        const previousWorkspace = captureObservedScanningSession(actor);
        const touch = !options.keepIdle && !gate?.guestOnly;
        if (gate?.guestOnly) markGuestRoute(c);
        if (!actor.terminal) withRole(actor, await boundStaff(ctx, scanner, pendingStaff, touch));
        if (!actor.settings.staffSignIn && scanner.staffId) await unbindStaff(ctx, scanner);
        if (scanner.staffId !== boundBefore) {
          actor.staff = null;
          // Clearing a binding is a volatile write: it moves no epoch, so the workspace stays
          // as observed. Only the device row stamp the observation carries is refreshed.
          if (
            actor.scanningSession &&
            (!previousWorkspace ||
              !restoreObservedScanningSession(actor, {
                ...previousWorkspace,
                device: { ...previousWorkspace.device, updated_at: scanner.updatedAt },
              }))
          )
            throw unauthenticated();
        }
      }
      withRole(actor, actor.settings.staffSignIn ? actor.staff : null);
      if (gate) kioskRole(actor, gate);
      // A person who has not taken the new PIN the server set may only fetch it, sign out or look at the session.
      if (actor.staff?.pinResetRequired && !pinResetExempt(c.req.method, c.req.path))
        throw pinResetRequired();
    }
    await captureScanEpochs(ctx.env.DB, actor, scannerEpochs, pendingStaff?.pinHash, reads);
    if (actor.role === null && !options.staffOptional)
      throw new ForbiddenError('Sign in to scan.', 'STAFF_REQUIRED');
    await assertDeviceAdmits(c, ctx, actor);
  }
}
