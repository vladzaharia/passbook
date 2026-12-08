import type { Personalization } from '../../../passkit/types.ts';
import type { CheckInPolicy } from '../../../shared/contracts/check-in.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import { batch, classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { getPassCheckIn, putPassCheckIn } from '../passes/check-in.ts';
import { createPassRow } from '../passes/create.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { voidPass } from '../passes/service.ts';
import type { activeRelease } from '../templates/releases.ts';
import {
  currentPasses,
  formsPasses,
  markVoided,
  type PracticePassRow,
  registerPass,
  retiredUnvoided,
  spareSlots,
} from './repo-practice.ts';
import {
  activeStaffCount,
  archiveIfSparesStmt,
  type ClaimPlace,
  claimSpareStmt,
  slotHeld,
} from './repo-practice-claims.ts';
import { PRINT_SLOT } from './repo-practice-print.ts';

type Release = NonNullable<Awaited<ReturnType<typeof activeRelease>>>;
const HOUR = 3_600_000;

/**
 * Each scanned persona's pass, on the kit template. `state` is what the server sets so the scan
 * gives the persona's verdict; the rest (a bundle, an approval or ID rule, a guest window, a stay)
 * comes from the template and the practice script. P4 is the kit's not-found code; Morgan and Sam
 * have no pass. Per-person passes are spares a console sync makes and a scanner claims.
 */
export const PRACTICE_PASS_PERSONAS: ReadonlyArray<{
  id: PersonaId;
  perStaff: boolean;
  state?: 'voided' | 'not_yet_valid' | 'ended';
}> = [
  { id: 'p1', perStaff: true },
  { id: 'p2', perStaff: false, state: 'voided' },
  { id: 'p3', perStaff: false, state: 'not_yet_valid' },
  { id: 'p5', perStaff: false },
  { id: 'p6', perStaff: false },
  { id: 'p7', perStaff: false },
  { id: 'p8', perStaff: false, state: 'ended' },
  { id: 'p9', perStaff: true },
  { id: 'p10', perStaff: false },
  { id: 'drew', perStaff: false },
  { id: 'lc_verified', perStaff: false },
  { id: 'lc_old', perStaff: false },
  { id: 'lc_static', perStaff: false },
  { id: 'lc_kind', perStaff: false },
];
export const PER_STAFF = PRACTICE_PASS_PERSONAS.filter((p) => p.perStaff).map((p) => p.id);

/**
 * Spares of each per-person persona a console sync keeps ready for scanners to claim: a round start
 * and three chapter resets per staff member before the next sync (a print syncs too), within bounds.
 */
export const SPARES_PER_STAFF = 4;
const SPARES_MIN = 3;
const SPARES_MAX = 40;
export const spareTarget = (staff: number) =>
  Math.min(SPARES_MAX, Math.max(SPARES_MIN, SPARES_PER_STAFF * staff));
/** Retired passes voided per console sync. */
const VOID_BATCH = 50;

export interface PassWriter {
  userId: string;
  authority: TenantPassWrite;
}

export interface KitPlace {
  orgId: string;
  liveSessionId: string;
  templateId: string;
}

/** Every template field named like a name shows the persona and the Practice mark. */
function labelled(sample: Personalization, name: string): Personalization {
  const label = `${name} (Practice)`;
  const out: Personalization = { ...sample };
  let named = false;
  for (const key of Object.keys(out))
    if (/name$/i.test(key) && typeof out[key] === 'string') {
      out[key] = label;
      named = true;
    }
  return named ? out : { ...out, name: label };
}

const scopeOf = (orgId: string) => ({
  orgId,
  mode: 'test' as const,
  principal: 'session' as const,
});
const actorOf = (w: PassWriter) => ({ type: 'user', id: w.userId }) as const;

async function voidOne(ctx: ServiceContext, w: PassWriter, orgId: string, passId: string) {
  await voidPass(ctx, actorOf(w), passId, scopeOf(orgId), w.authority);
}

/** The window that makes the persona's verdict; refreshed so Riley stays tomorrow's. */
function windowFor(state: 'not_yet_valid' | 'ended', now: number): CheckInPolicy {
  return state === 'not_yet_valid'
    ? { validFrom: now + 24 * HOUR, validUntil: now + 48 * HOUR }
    : { validFrom: now - 48 * HOUR, validUntil: now - 24 * HOUR };
}

async function applyState(
  ctx: ServiceContext,
  w: PassWriter,
  orgId: string,
  passId: string,
  state: 'voided' | 'not_yet_valid' | 'ended',
) {
  if (state === 'voided') return voidOne(ctx, w, orgId, passId);
  await putPassCheckIn(
    ctx,
    actorOf(w),
    passId,
    windowFor(state, ctx.clock.now()),
    scopeOf(orgId),
    w.authority,
  );
}

/**
 * Signs one persona pass, then registers it. A slot a concurrent sync already filled is skipped before
 * signing; one it fills meanwhile wins, and this pass is voided. Null in both cases.
 */
async function issue(
  ctx: ServiceContext,
  w: PassWriter,
  place: KitPlace,
  release: Release,
  manifest: Awaited<ReturnType<typeof resolveTemplate>>['manifest'],
  personaId: string,
  slot: number,
) {
  if (await slotHeld(ctx.env.DB, { ...place, personaId, slot })) return null;
  const passId = ctx.ids.id();
  await createPassRow(ctx, {
    orgId: place.orgId,
    templateId: place.templateId,
    templateVersion: release.version,
    releaseId: release.id,
    releaseGeneration: release.generation,
    input: labelled(manifest.sample, PERSONAS[personaId as PersonaId]?.name ?? 'Forms'),
    passId,
    source: 'manual',
    mode: 'test',
    actor: actorOf(w),
    execution: { kind: 'tenant', authority: w.authority },
  });
  try {
    await registerPass(ctx.env.DB, {
      passId,
      ...place,
      personaId,
      staffId: null,
      slot,
      generation: 1,
      now: ctx.clock.now(),
    });
  } catch (e) {
    if (classifyD1Error(e)?.kind !== 'unique') throw e;
    ctx.log.info('scan.practice_pass_raced', { orgId: place.orgId, code: 'unique' });
    await voidOne(ctx, w, place.orgId, passId);
    return null;
  }
  return passId;
}

/**
 * The console's half: shared passes once and kept in their state, spares topped up, one print pass
 * per per-person persona (made once), retired passes voided. A scanner cannot sign, so it only claims what this leaves.
 */
export async function stockPasses(
  ctx: ServiceContext,
  w: PassWriter,
  place: KitPlace,
  release: Release,
) {
  const db = ctx.env.DB;
  const have = await currentPasses(db, place.orgId, place.liveSessionId, place.templateId, null);
  const spares = spareTarget(await activeStaffCount(db, place.orgId));
  const manifest = (await resolveTemplate(ctx, place.orgId, place.templateId, release.version))
    .manifest;
  for (const persona of PRACTICE_PASS_PERSONAS) {
    if (persona.perStaff) {
      const slots = new Set(
        await spareSlots(db, place.orgId, place.liveSessionId, place.templateId, persona.id),
      );
      for (let slot = 1; slot <= spares; slot++)
        if (!slots.has(slot)) await issue(ctx, w, place, release, manifest, persona.id, slot);
      await issue(ctx, w, place, release, manifest, persona.id, PRINT_SLOT);
      continue;
    }
    const row = have.find((p) => p.persona_id === persona.id);
    const passId = row?.pass_id ?? (await issue(ctx, w, place, release, manifest, persona.id, 0));
    if (passId && persona.state) await keepState(ctx, w, place.orgId, passId, persona.state, row);
  }
  for (const passId of await retiredUnvoided(db, place.orgId, place.liveSessionId, VOID_BATCH)) {
    await voidOne(ctx, w, place.orgId, passId);
    await markVoided(db, place.orgId, passId, ctx.clock.now());
  }
}

/** A new pass gets its state; an existing one is repaired when it drifted (still active, window passed). */
async function keepState(
  ctx: ServiceContext,
  w: PassWriter,
  orgId: string,
  passId: string,
  state: 'voided' | 'not_yet_valid' | 'ended',
  row: PracticePassRow | undefined,
) {
  if (!row) return applyState(ctx, w, orgId, passId, state);
  if (state === 'voided') {
    if (row.status === 'active') await voidOne(ctx, w, orgId, passId);
    return;
  }
  const from = (await getPassCheckIn(ctx, passId, scopeOf(orgId))).effective.validFrom;
  const now = ctx.clock.now();
  const drifted = state === 'not_yet_valid' ? (from ?? 0) < now + HOUR : from == null;
  if (drifted) await applyState(ctx, w, orgId, passId, state);
}

const claims = (db: D1Database, c: ClaimPlace) =>
  PER_STAFF.map((personaId) => claimSpareStmt(db, { ...c, personaId }));

/** Gives a person their own passes from the spares, one per persona; a missing spare is left for a sync. */
export async function claimOwnPasses(ctx: ServiceContext, place: KitPlace, staffId: string) {
  await batch(ctx.env.DB, claims(ctx.env.DB, { ...place, staffId }));
}

/**
 * A chapter start: retires the person's passes and claims the next generation in one transaction, but
 * only while a spare of every per-person persona is left. `after` runs right after the retire, in the
 * same transaction. True when the passes were swapped.
 */
export async function swapOwnPasses(
  ctx: ServiceContext,
  place: KitPlace,
  staffId: string,
  now: number,
  after: D1PreparedStatement[],
) {
  const db = ctx.env.DB;
  const c = { ...place, staffId };
  const [archived] = await batch(db, [
    archiveIfSparesStmt(db, c, PER_STAFF, now),
    ...after,
    ...claims(db, c),
  ]);
  return (archived?.meta.changes ?? 0) > 0;
}

/** The persona id of a template's shared forms pass: the code its forms pages print. */
export const FORMS_PERSONA = 'forms';

/** One shared forms pass for a mirrored template; a resync finds it held and makes no second. */
export async function stockFormsPass(
  ctx: ServiceContext,
  w: PassWriter,
  place: KitPlace,
  release: Release,
) {
  const held = (await formsPasses(ctx.env.DB, place.orgId, place.liveSessionId)).some(
    (p) => p.template_id === place.templateId,
  );
  if (held) return;
  const manifest = (await resolveTemplate(ctx, place.orgId, place.templateId, release.version))
    .manifest;
  await issue(ctx, w, place, release, manifest, FORMS_PERSONA, 0);
}
