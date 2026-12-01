import { guestUntil } from '../../../passkit/template/access/decide.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { fromBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { insertGuestCode } from './repo-guest-codes.ts';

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

/** The digest a code is stored and looked up by: scoped to the org and mode, so no two orgs share a row. */
export const guestCodeDigest = (env: object, orgId: string, mode: Mode, code: string) =>
  keyedDigest(env, 'guest-code.v1', `${orgId}\n${mode}\n${code}`);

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

/** Issue path: the input with a fresh code in the guest code field, or the input untouched. */
export async function withGuestCode(
  ctx: ServiceContext,
  q: {
    orgId: string;
    mode: Mode;
    passId: string;
    manifest: TemplateManifest;
    input: Personalization;
  },
): Promise<Personalization> {
  const now = ctx.clock.now();
  const slot = await guestCodeSlot(ctx, { ...q, createdAt: now });
  if (!slot) return q.input;
  const { code } = await reserveGuestCode(ctx, { ...q, expiresAt: slot.expiresAt });
  return { ...q.input, [slot.field]: code };
}
