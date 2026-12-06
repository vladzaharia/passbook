import { guestUntil } from '../../../passkit/template/access/decide.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { GUEST_CODE_MAX_WINDOW_MS } from '../../../shared/contracts/guest-codes.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getPassForWrite } from '../passes/pass-access.ts';
import { GUEST_CODE_KIND, GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import type { ScopeArg } from '../passes/scope.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import type { QuadPlan } from '../quad-codes/repo.ts';
import { setGuestExpiry } from '../quad-codes/repo-guest.ts';
import { guestTextOfPlan, planGuestQuad } from '../quad-codes/service.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';

/** The input a guest code lives in and when it ends, or null: not a guest template, or not a guest plan. */
export async function guestCodeSlot(
  ctx: ServiceContext,
  q: { orgId: string; manifest: TemplateManifest; input: Personalization; createdAt: number },
): Promise<{ field: string; expiresAt: number } | null> {
  const field = q.manifest.scan?.roles?.guestCode;
  const access = q.manifest.scan?.access;
  if (!field || !access) return null;
  const merged = applyDefaults(q.manifest, q.input);
  const plan = access.plans.find((p) => p.id === merged[access.input.plan]);
  if (plan?.kind !== 'guest') return null;
  const zone = await readOrgTimeZone(ctx.env.DB, q.orgId);
  const until = guestUntil(access, plan, merged, q.createdAt, zone);
  return { field, expiresAt: Math.min(until, q.createdAt + GUEST_CODE_MAX_WINDOW_MS) };
}

/**
 * Issue path: the input with the guest sentinel in the guest code field (the code itself is derived at emit and
 * never stored in pass data), and the planned row for the caller to insert in the pass's own batch. `text` is
 * the code to show once.
 */
export async function withGuestCode(
  ctx: ServiceContext,
  p: { orgId: string; mode: Mode },
  passId: string,
  manifest: TemplateManifest,
  stamped: Personalization,
): Promise<{
  input: Personalization;
  plan: QuadPlan | null;
  text: string | null;
  hold: () => Promise<void>;
  release: () => Promise<void>;
}> {
  const none = {
    input: stamped,
    plan: null,
    text: null,
    hold: async () => {},
    release: async () => {},
  };
  const slot = await guestCodeSlot(ctx, {
    ...p,
    manifest,
    input: stamped,
    createdAt: ctx.clock.now(),
  });
  if (!slot) return none;
  const plan = await planGuestQuad(ctx, { id: passId, ...p }, slot.expiresAt);
  return {
    input: { ...stamped, [slot.field]: GUEST_CODE_SENTINEL },
    plan,
    text: await guestTextOfPlan(ctx, plan),
    hold: async () => {},
    release: async () => {},
  };
}

/** Moves the rows of a pass to its new guest window, after a publish changed the window inputs. */
export async function syncGuestCodeExpiry(
  ctx: ServiceContext,
  pass: {
    id: string;
    orgId: string;
    mode: Mode;
    createdAt: number;
    personalization: Personalization;
  },
  manifest: TemplateManifest,
): Promise<void> {
  const slot = await guestCodeSlot(ctx, {
    orgId: pass.orgId,
    manifest,
    input: pass.personalization,
    createdAt: pass.createdAt,
  });
  if (slot) await setGuestExpiry(ctx.env.DB, pass.orgId, pass.id, slot.expiresAt);
}

/** The guest sentinel is the server's alone: no supplied input may carry it, except the guest field when `keep` says it is held. */
export function assertNoGuestSentinel(input: Personalization, keepField?: string): void {
  const rest = keepField
    ? Object.fromEntries(Object.entries(input).filter(([k]) => k !== keepField))
    : input;
  if (JSON.stringify(rest).includes(GUEST_CODE_SENTINEL)) throw GUEST_CODE_KIND.reserved();
}

/** A guest code is written at issue and by rotate: no edit of the pass may change or clear its field. */
export async function assertGuestCodeUntouched(
  ctx: ServiceContext,
  passId: string,
  scope: ScopeArg,
  input: Personalization | undefined,
): Promise<void> {
  if (!input || Object.keys(input).length === 0) return;
  const pass = await getPassForWrite(ctx.env.DB, passId, scope);
  const template = await resolveTemplate(ctx, pass.orgId, pass.templateId, pass.templateVersion);
  const field = template.manifest.scan?.roles?.guestCode;
  if (field && Object.hasOwn(input, field) && input[field] !== pass.personalization[field])
    throw new ValidationError('The guest code cannot be edited. Rotate it instead.', [
      { path: `input.${field}`, message: 'Rotate the guest code instead.' },
    ]);
}
