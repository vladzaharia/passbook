import type { PracticeKit } from '../../../shared/contracts/scan-practice-kit.ts';
import type { Admits } from '../../../shared/contracts/scanners.ts';
import {
  ScanningSessionSettingsSchema,
  SessionHoursSchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import { batch } from '../../platform/db.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { activeRelease } from '../templates/releases.ts';
import { admitsJson, storedAdmits } from './admits.ts';
import {
  createPersonaPass,
  type PersonaPassInput,
  PRACTICE_PASS_PERSONAS,
} from './practice-passes.ts';
import {
  archiveStaffPasses,
  currentPasses,
  insertKit,
  kitRow,
  lastGeneration,
  type PracticeKitRow,
  practiceScans,
  resetCount,
  staffExists,
  updateKit,
  zoneIdsOf,
} from './repo-practice.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import { insertScanningSession } from './scanning-session-insert.ts';
import { applyScanningSessionUpdate } from './scanning-sessions.ts';

export interface PracticeActor {
  userId: string;
  authority: TenantPassWrite;
  /** Writes the mirror session: needs scanning:manage, where the passes need passes:operate. */
  setupAuthority: TenantPassWrite;
}

/** The mirror keeps the live settings, less the check-in event: events are bound to one mode. */
function mirrorSettings(raw: string): { json: string; dropped: boolean } {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ValidationError(
      'The scanning session settings are unreadable.',
      [],
      'PRACTICE_SETTINGS',
    );
  }
  const checkIn = value.checkIn as Record<string, unknown> | undefined;
  if (!checkIn || checkIn.eventId === undefined) return { json: raw, dropped: false };
  const { eventId: _dropped, ...rest } = checkIn;
  return { json: JSON.stringify({ ...value, checkIn: rest }), dropped: true };
}

const notFound = () =>
  new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');

function requireTestAuthority(authority: TenantPassWrite, orgId: string) {
  if (authority.mode !== 'test' || authority.orgId !== orgId)
    throw new ValidationError('Practice runs in Test mode.', [], 'PRACTICE_TEST_MODE');
}

async function view(
  ctx: ServiceContext,
  kit: PracticeKitRow,
  extra: { unmirrored: string[]; dropped: boolean },
  staffId: string | null,
): Promise<PracticeKit> {
  const rows = await currentPasses(ctx.env.DB, kit.live_session_id, staffId);
  return {
    liveSessionId: kit.live_session_id,
    testSessionId: kit.test_session_id,
    edition: kit.edition,
    syncedAt: kit.synced_at,
    passes: rows.map((r) => ({
      passId: r.pass_id,
      personaId: r.persona_id,
      templateId: r.template_id,
      staffId: r.staff_id,
      generation: r.generation,
      mark: 'Practice' as const,
    })),
    unmirroredTemplateIds: extra.unmirrored,
    droppedEvents: extra.dropped,
  };
}

async function releasedSplit(ctx: ServiceContext, orgId: string, admits: Admits | null) {
  const released: string[] = [];
  const unmirrored: string[] = [];
  for (const id of admits?.templateIds ?? []) {
    const release = await activeRelease(ctx, id, orgId, 'test', 'apple');
    (release ? released : unmirrored).push(id);
  }
  return { released, unmirrored };
}

/**
 * Creates or re-syncs the Test mirror of a Live session. A synced mirror keeps its id, its devices and
 * its persona passes; a sync only moves its setup to the Live one's.
 */
export async function syncPracticeKit(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  actor: PracticeActor,
  staffId: string | null,
): Promise<PracticeKit> {
  if (live.mode !== 'live') throw notFound();
  requireTestAuthority(actor.authority, live.org_id);
  const db = ctx.env.DB;
  const admits = storedAdmits(live.accepts);
  if (admits === undefined)
    throw new ValidationError(
      'The scanning session accepts are unreadable.',
      [],
      'PRACTICE_SETTINGS',
    );
  const { released, unmirrored } = await releasedSplit(ctx, live.org_id, admits);
  const settings = mirrorSettings(live.settings);
  const dropped = settings.dropped || (admits?.eventIds.length ?? 0) > 0;
  const accepts = admits ? admitsJson({ templateIds: released, eventIds: [] }) : null;
  const zoneIds = await zoneIdsOf(db, live.id);
  const edition = (
    await sha256Hex(JSON.stringify([accepts, settings.json, live.hours, live.time_zone, zoneIds]))
  )
    .slice(0, 4)
    .toUpperCase();
  const parsedSettings = ScanningSessionSettingsSchema.partial().safeParse(
    JSON.parse(settings.json),
  );
  const parsedHours =
    live.hours === null ? null : SessionHoursSchema.safeParse(JSON.parse(live.hours));
  if (!parsedSettings.success || (parsedHours && !parsedHours.success))
    throw new ValidationError(
      'The scanning session settings are unreadable.',
      [],
      'PRACTICE_SETTINGS',
    );
  const hours = parsedHours?.data ?? null;
  const existing = await kitRow(db, live.id);
  const now = ctx.clock.now();
  const name = `${live.name} (Practice)`;
  const admitsInput = admits ? { templateIds: released, eventIds: [] } : null;
  let testSessionId = existing?.test_session_id;
  if (testSessionId) {
    await applyScanningSessionUpdate(
      ctx,
      actor.userId,
      testSessionId,
      {
        name,
        status: 'active',
        timeZone: live.time_zone,
        accepts: admitsInput,
        settings: parsedSettings.data,
        zoneIds,
        hours,
        remoteApprovals: live.remote_approvals === 1,
      },
      actor.setupAuthority,
    );
  } else {
    testSessionId = await insertScanningSession(
      ctx,
      actor.userId,
      'test',
      {
        orgId: live.org_id,
        name,
        timeZone: live.time_zone,
        accepts: admitsInput,
        settings: parsedSettings.data,
        zoneIds,
        hours,
      },
      actor.setupAuthority,
    );
    if (live.remote_approvals === 1)
      await applyScanningSessionUpdate(
        ctx,
        actor.userId,
        testSessionId,
        { remoteApprovals: true },
        actor.setupAuthority,
      );
  }
  const kitWrite = {
    live_session_id: live.id,
    org_id: live.org_id,
    test_session_id: testSessionId,
    edition,
    synced_at: now,
  };
  await batch(db, [
    existing ? updateKit(db, kitWrite) : insertKit(db, { ...kitWrite, created_at: now }),
    auditStmt(db, ctx, {
      orgId: live.org_id,
      actorType: 'user',
      actorId: actor.userId,
      action: 'scan.practice_sync',
      targetType: 'scanning_session',
      targetId: live.id,
      detail: { testSessionId, edition, created: !existing },
    }),
  ]);
  ctx.log.info('scan.practice_synced', { orgId: live.org_id, created: !existing, edition });
  const kit = (await kitRow(db, live.id)) as PracticeKitRow;
  await ensurePasses(ctx, live, released, staffId, actor);
  return view(ctx, kit, { unmirrored, dropped }, staffId);
}

/** Shared passes once, a person's own passes when they have none yet in the current generation. */
async function ensurePasses(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  templateIds: string[],
  staffId: string | null,
  actor: PracticeActor,
) {
  const have = await currentPasses(ctx.env.DB, live.id, staffId);
  const last = staffId ? await lastGeneration(ctx.env.DB, live.id, staffId) : 0;
  const ownCurrent = have.some((p) => p.staff_id === staffId && staffId !== null);
  const generation = last === 0 || ownCurrent ? Math.max(1, last) : last + 1;
  for (const templateId of templateIds) {
    for (const persona of PRACTICE_PASS_PERSONAS) {
      if (persona.perStaff && !staffId) continue;
      if (have.some((p) => p.persona_id === persona.id && p.template_id === templateId)) continue;
      const input: PersonaPassInput = {
        orgId: live.org_id,
        liveSessionId: live.id,
        templateId,
        staffId,
        generation: persona.perStaff ? generation : 1,
        userId: actor.userId,
        authority: actor.authority,
      };
      await createPersonaPass(ctx, input, persona);
    }
  }
}

export async function getPracticeKit(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string | null,
): Promise<PracticeKit> {
  const kit = await kitRow(ctx.env.DB, live.id);
  if (!kit) throw new NotFoundError('No practice kit yet.', 'PRACTICE_KIT_NOT_FOUND');
  const admits = storedAdmits(live.accepts);
  const { unmirrored } = await releasedSplit(ctx, live.org_id, admits ?? null);
  return view(ctx, kit, { unmirrored, dropped: (admits?.eventIds.length ?? 0) > 0 }, staffId);
}

/** Retires one person's passes and issues fresh ones, so a chapter starts clean. */
export async function resetPractice(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string,
  actor: PracticeActor,
  chapter: string | undefined,
): Promise<PracticeKit> {
  requireTestAuthority(actor.authority, live.org_id);
  const db = ctx.env.DB;
  if (!(await kitRow(db, live.id)))
    throw new NotFoundError('No practice kit yet.', 'PRACTICE_KIT_NOT_FOUND');
  if (!(await staffExists(db, live.org_id, staffId)))
    throw new NotFoundError('Staff member not found.', 'STAFF_NOT_FOUND');
  const next = (await lastGeneration(db, live.id, staffId)) + 1;
  await batch(db, [
    auditStmt(db, ctx, {
      orgId: live.org_id,
      actorType: 'user',
      actorId: actor.userId,
      action: 'scan.practice_reset',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { sessionId: live.id, chapter: chapter ?? null, generation: next },
    }),
  ]);
  await archiveStaffPasses(db, live.id, staffId, ctx.clock.now());
  ctx.log.info('scan.practice_reset', { orgId: live.org_id, generation: next });
  const kit = await syncPracticeKit(ctx, live, actor, staffId);
  return kit;
}

export async function practiceHistory(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string,
) {
  const db = ctx.env.DB;
  const kit = await kitRow(db, live.id);
  if (!kit) throw new NotFoundError('No practice kit yet.', 'PRACTICE_KIT_NOT_FOUND');
  const [rows, resets] = await Promise.all([
    practiceScans(db, live.org_id, kit.test_session_id, staffId, 200),
    resetCount(db, live.id, staffId),
  ]);
  return {
    scans: rows.map((r) => ({
      scanId: r.id,
      at: r.at,
      personaId: r.persona_id,
      outcome: r.outcome,
      reason: r.reason,
      mark: 'Practice' as const,
    })),
    resets,
  };
}
