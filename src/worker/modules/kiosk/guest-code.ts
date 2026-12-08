import { guestUntil } from '../../../passkit/template/access/decide.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import { fromBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  assertNoGuestMark,
  GUEST_CODE_KIND,
  GUEST_CODE_SENTINEL,
  type GuestCodeSeal,
  guestCodeDigest,
  sealGuestCode,
} from '../passes/guest-code-seal.ts';
import { getPassForWrite } from '../passes/pass-access.ts';
import type { ScopeArg } from '../passes/scope.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import {
  deleteGuestCode,
  guestCodeTaken,
  insertGuestCode,
  setGuestCodeExpiry,
} from './repo-guest-codes.ts';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TRIES = 8;

/** Six Crockford characters, five bits each, from 30 of 32 random bits: no modulo bias. */
export function newGuestCode(ctx: ServiceContext): string {
  const b = fromBase64Url(ctx.ids.token(4));
  const bits = (((b[0] ?? 0) << 24) | ((b[1] ?? 0) << 16) | ((b[2] ?? 0) << 8) | (b[3] ?? 0)) >>> 0;
  let code = '';
  for (let i = 0; i < 6; i++) code += ALPHABET[(bits >>> (27 - 5 * i)) & 31];
  return code;
}

export { guestCodeDigest };

interface Slot {
  orgId: string;
  mode: Mode;
  passId: string;
  expiresAt: number;
}

/** Draws codes until one is free. Returns it with its digest; the row exists when this returns. */
export async function reserveGuestCode(
  ctx: ServiceContext,
  slot: Slot,
): Promise<{ code: string; digest: string }> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const code = newGuestCode(ctx);
    const digest = await guestCodeDigest(ctx.env, slot.orgId, slot.mode, code);
    try {
      await insertGuestCode(ctx.env.DB, { ...slot, digest, now: ctx.clock.now() });
      return { code, digest };
    } catch (error) {
      if (classifyD1Error(error)?.kind !== 'unique') throw error;
    }
  }
  throw new ConflictError('Could not make a guest code. Try again.', 'GUEST_CODE_EXHAUSTED');
}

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
  return { field, expiresAt: guestUntil(access, plan, merged, q.createdAt, zone) };
}

/**
 * Issue path: the input with the guest code mark in the guest code field (or untouched), the fresh, unused
 * code for the build, and its sealed copy. Nothing is stored
 * until `hold`, which the caller runs inside the protected region just before the pass insert; `release`
 * drops the row again, and does nothing before `hold` has succeeded. The unique digest is the guarantee: a
 * code taken in the meantime fails `hold`, and the issue is retried.
 */
export async function withGuestCode(
  ctx: ServiceContext,
  p: { orgId: string; mode: Mode },
  passId: string,
  manifest: TemplateManifest,
  stamped: Personalization,
): Promise<{
  input: Personalization;
  guestCode?: string;
  guestSeal?: GuestCodeSeal;
  hold: () => Promise<void>;
  release: () => Promise<void>;
}> {
  assertNoGuestMark(stamped);
  const q = { ...p, passId, manifest, input: stamped };
  const none = { input: q.input, hold: async () => {}, release: async () => {} };
  const slot = await guestCodeSlot(ctx, { ...q, createdAt: ctx.clock.now() });
  if (!slot) return none;
  const given = stamped[slot.field];
  if (given !== undefined && given !== '') throw GUEST_CODE_KIND.reserved();
  let code = '';
  let digest = '';
  for (let attempt = 0; attempt < TRIES; attempt++) {
    code = newGuestCode(ctx);
    digest = await guestCodeDigest(ctx.env, q.orgId, q.mode, code);
    if (!(await guestCodeTaken(ctx.env.DB, q.orgId, q.mode, digest))) break;
    if (attempt === TRIES - 1)
      throw new ConflictError('Could not make a guest code. Try again.', 'GUEST_CODE_EXHAUSTED');
  }
  let held = false;
  return {
    input: { ...q.input, [slot.field]: GUEST_CODE_SENTINEL },
    guestCode: code,
    guestSeal: await sealGuestCode(ctx.env, code, { passId, orgId: q.orgId, digest }),
    hold: async () => {
      try {
        await insertGuestCode(ctx.env.DB, {
          orgId: q.orgId,
          mode: q.mode,
          passId: q.passId,
          digest,
          expiresAt: slot.expiresAt,
          now: ctx.clock.now(),
        });
      } catch (error) {
        if (classifyD1Error(error)?.kind !== 'unique') throw error;
        throw new ConflictError('Could not make a guest code. Try again.', 'GUEST_CODE_EXHAUSTED');
      }
      held = true;
    },
    release: async () => {
      if (held) await deleteGuestCode(ctx.env.DB, q.orgId, q.mode, digest);
    },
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
  if (slot) await setGuestCodeExpiry(ctx.env.DB, pass, slot.expiresAt);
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
  if (
    field &&
    Object.hasOwn(input, field) &&
    input[field] !== pass.personalization[field] &&
    !(input[field] === '' && pass.personalization[field] === GUEST_CODE_SENTINEL)
  )
    throw new ValidationError(
      'The guest code cannot be edited. Rotate it instead.',
      [{ path: `input.${field}`, message: 'Rotate the guest code instead.' }],
      'GUEST_CODE_RESERVED',
    );
}
