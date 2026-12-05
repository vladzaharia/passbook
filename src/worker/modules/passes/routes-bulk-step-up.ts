import type { Context } from 'hono';
import { isRecentSignIn } from '../../../shared/sign-in.ts';
import type { AppBindings } from '../../platform/context.ts';
import { peekBody, requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { assertOrg, passScopeOf, svc } from './http.ts';
import { badgeLinkOrgOf } from './repo-linked.ts';

/** A person session voiding, unvoiding or removing more passes than this in one call is asked to sign in again. */
export const BULK_STEP_UP_OVER = 25;

const asked = (action: unknown): boolean =>
  action === 'void' || action === 'unvoid' || action === 'remove';
const countOf = (v: unknown): number => (Array.isArray(v) ? v.length : Number(v));

/** `POST /passes/bulk`: ids, or a filter selection with the count the admin saw. */
export function bulkNeedsStepUp(body: Record<string, unknown>): boolean {
  if (!asked(body.action)) return false;
  const selection = body.selection as Record<string, unknown> | undefined;
  const n = Array.isArray(body.ids)
    ? body.ids.length
    : Array.isArray(selection?.ids)
      ? selection.ids.length
      : countOf(selection?.expectCount);
  return !(n <= BULK_STEP_UP_OVER);
}

/** `POST /passes/bulk-runs`: the count the admin saw. */
export function bulkRunNeedsStepUp(body: Record<string, unknown>): boolean {
  if (!asked(body.action)) return false;
  const selection = body.selection as Record<string, unknown> | undefined;
  return !(countOf(selection?.expectCount) <= BULK_STEP_UP_OVER);
}

/** `POST /broadcasts` change with `$void`: explicit pass ids, or the count the admin saw; no count asks. */
export function voidChangeNeedsStepUp(body: Record<string, unknown>): boolean {
  const patch = body.patch as Record<string, unknown> | undefined;
  if (body.kind !== 'change' || patch?.$void !== true) return false;
  const target = body.target as Record<string, unknown> | undefined;
  const n = Array.isArray(target?.passIds) ? target.passIds.length : countOf(target?.expectCount);
  return !(n <= BULK_STEP_UP_OVER);
}

/** A staff badge pass's resend and new link ask a person session to sign in again; a key is refused by the service. */
export const linkedPassStepUp = requireStepUp(STEP_UP_SECONDS, async (c: Context<AppBindings>) => {
  // Scoped to the caller's org: another org's pass id answers like an unlinked one.
  const linkOrg = await badgeLinkOrgOf(c.env.DB, c.req.param('id') ?? '');
  if (!linkOrg) return false;
  const pinned = passScopeOf(c).orgId;
  if (pinned && pinned !== linkOrg) return false;
  try {
    assertOrg(c, linkOrg);
  } catch {
    return false;
  }
  return true;
});

/** True when a person session signed in again inside the step-up window: the proof the service is handed. */
export const steppedUpNow = (c: Context<AppBindings>): boolean => {
  const auth = c.var.auth;
  return (
    auth?.kind === 'session' && isRecentSignIn(auth.authTime, svc(c).clock.now(), STEP_UP_SECONDS)
  );
};

export const stepUpWhen = (needs: (body: Record<string, unknown>) => boolean) =>
  requireStepUp(STEP_UP_SECONDS, async (c: Context<AppBindings>) => needs(await peekBody(c)));
