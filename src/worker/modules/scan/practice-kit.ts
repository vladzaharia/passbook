import {
  type PracticeKit,
  practiceCodeDigest,
} from '../../../shared/contracts/scan-practice-kit.ts';
import type { Admits } from '../../../shared/contracts/scanners.ts';
import { batch } from '../../platform/db.ts';
import { AppError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { activeRelease } from '../templates/releases.ts';
import { storedAdmits } from './admits.ts';
import { ensurePracticeManagerRow } from './practice-manager-make.ts';
import { ensureMirror, mirrorInputs } from './practice-mirror.ts';
import { claimOwnPasses, PER_STAFF, stockFormsPass, stockPasses } from './practice-passes.ts';
import {
  archiveOtherTemplates,
  currentPasses,
  formsPasses,
  kitRow,
  type PracticeKitRow,
  type PracticePassRow,
  practiceScans,
  resetCount,
  staffExists,
  updateKit,
} from './repo-practice.ts';
import { linkPracticeBadge } from './repo-practice-badge.ts';
import { printPasses } from './repo-practice-print.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

export interface PracticeActor {
  userId: string;
  authority: TenantPassWrite;
  /** Writes the mirror session: needs scanning:manage, where the passes need passes:operate. */
  setupAuthority: TenantPassWrite;
}

const notFound = () =>
  new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
export const noKit = () => new NotFoundError('No practice kit yet.', 'PRACTICE_KIT_NOT_FOUND');
export const testOnly = () =>
  new ValidationError('Practice runs in Test mode.', [], 'PRACTICE_TEST_MODE');

function requireTestAuthority(authority: TenantPassWrite, orgId: string) {
  if (authority.mode !== 'test' || authority.orgId !== orgId) throw testOnly();
}

export interface KitExtras {
  unmirrored: string[];
  dropped: boolean;
  /** A reset found no spares and kept the person's passes: a console sync refills them. */
  held?: boolean;
}

/**
 * A practice pass row's plain scan code, opened through the seal; null (logged) when the seal is gone.
 * Any new importer must join SEAM_CALLERS in tools/check-scan-code.ts.
 */
export async function practiceCodeOf(ctx: ServiceContext, orgId: string, r: PracticePassRow) {
  return scanCodeOf(ctx, {
    id: r.pass_id,
    orgId,
    scanCodeDigest: r.scan_code,
  }).catch((error: unknown) => {
    if (!(error instanceof AppError) || error.code !== 'SCAN_CODE_SEAL_MISSING') throw error;
    ctx.log.error('scan.practice_code_unreadable', {
      orgId,
      passId: r.pass_id,
      code: error.code,
    });
    return null;
  });
}

/**
 * The rows with each pass's real scan code. A pass whose sealed code cannot be read has no code, like a
 * pass without one: it is logged and the rest of the kit still shows.
 */
async function withCodes(ctx: ServiceContext, orgId: string, rows: PracticePassRow[]) {
  return Promise.all(rows.map(async (r) => ({ ...r, code: await practiceCodeOf(ctx, orgId, r) })));
}

/** What a kit shows: its template's shared passes, and the person's own when a staff id is given. */
export async function kitView(
  ctx: ServiceContext,
  kit: PracticeKitRow,
  extra: KitExtras,
  staffId: string | null,
): Promise<PracticeKit> {
  const rows = kit.template_id
    ? [
        ...(
          await currentPasses(ctx.env.DB, kit.org_id, kit.live_session_id, kit.template_id, staffId)
        ).filter((r) => r.persona_id !== 'forms'),
        ...(await formsPasses(ctx.env.DB, kit.org_id, kit.live_session_id)),
        // The paper's codes: a read of one is in the kit (the server maps it to the person's own pass).
        ...(await printPasses(ctx.env.DB, kit.org_id, kit.live_session_id, kit.template_id)),
      ]
    : [];
  const own = new Set(rows.filter((r) => r.staff_id !== null).map((r) => r.persona_id));
  return {
    liveSessionId: kit.live_session_id,
    testSessionId: kit.test_session_id,
    edition: kit.edition,
    syncedAt: kit.synced_at,
    passes: await Promise.all(
      (await withCodes(ctx, kit.org_id, rows)).map(async (r) => ({
        passId: r.pass_id,
        personaId: r.persona_id,
        templateId: r.template_id,
        staffId: r.staff_id,
        generation: r.generation,
        codeDigest: r.code === null ? null : await practiceCodeDigest(kit.code_salt, r.code),
        mark: 'Practice' as const,
      })),
    ),
    unmirroredTemplateIds: extra.unmirrored,
    droppedEvents: extra.dropped,
    notFoundCode: kit.not_found_code,
    codeSalt: kit.code_salt,
    // Without a template a sync cannot help: the session accepts no pass type with a Test release.
    refill:
      kit.template_id !== null &&
      staffId !== null &&
      (extra.held === true || PER_STAFF.some((p) => !own.has(p))),
  };
}

/** Accepted templates split by whether they have an approved Test release; one release read each. */
async function releasedSplit(ctx: ServiceContext, orgId: string, admits: Admits | null) {
  const released = new Map<string, NonNullable<Awaited<ReturnType<typeof activeRelease>>>>();
  const unmirrored: string[] = [];
  for (const id of admits?.templateIds ?? []) {
    const release = await activeRelease(ctx, id, orgId, 'test', 'apple');
    if (release) released.set(id, release);
    else unmirrored.push(id);
  }
  return { released, unmirrored };
}

function admitsOf(live: ScanningSessionRow) {
  const admits = storedAdmits(live.accepts);
  if (admits === undefined)
    throw new ValidationError(
      'The scanning session accepts are unreadable.',
      [],
      'PRACTICE_SETTINGS',
    );
  return admits;
}

/**
 * Creates or re-syncs the Test mirror of a Live session. A synced mirror keeps its id, its devices and
 * its persona passes; a sync moves its setup to the Live one's. Personas live on the first accepted
 * template with a Test release (§1.4).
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
  if (staffId && !(await staffExists(db, live.org_id, staffId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const admits = admitsOf(live);
  const { released, unmirrored } = await releasedSplit(ctx, live.org_id, admits);
  const mirror = await mirrorInputs(ctx, live, admits, [...released.keys()]);
  const { kit, created } = await ensureMirror(ctx, live, actor, mirror.input, mirror.edition);
  await ensurePracticeManagerRow(ctx, actor, live.org_id);
  const [templateId, release] = [...released.entries()][0] ?? [null, null];
  const now = ctx.clock.now();
  if (templateId !== kit.template_id)
    await archiveOtherTemplates(db, live.org_id, live.id, templateId, now, [...released.keys()]);
  const synced: PracticeKitRow = {
    ...kit,
    template_id: templateId,
    edition: mirror.edition,
    synced_at: now,
  };
  await batch(db, [
    updateKit(db, synced),
    auditStmt(db, ctx, {
      orgId: live.org_id,
      actorType: 'user',
      actorId: actor.userId,
      action: 'scan.practice_sync',
      targetType: 'scanning_session',
      targetId: live.id,
      detail: { testSessionId: synced.test_session_id, edition: mirror.edition, created },
    }),
  ]);
  ctx.log.info('scan.practice_synced', { orgId: live.org_id, created, edition: mirror.edition });
  if (templateId && release) {
    const place = { orgId: live.org_id, liveSessionId: live.id, templateId };
    await stockPasses(ctx, actor, place, release);
    await linkPracticeBadge(db, { ...place, id: ctx.ids.id(), now });
    for (const [id, rel] of released)
      await stockFormsPass(ctx, actor, { ...place, templateId: id }, rel);
    if (staffId) await claimOwnPasses(ctx, place, staffId);
  }
  return kitView(ctx, synced, { unmirrored, dropped: mirror.dropped }, staffId);
}

async function liveKit(ctx: ServiceContext, live: ScanningSessionRow) {
  const kit = await kitRow(ctx.env.DB, live.org_id, live.id);
  if (!kit) throw noKit();
  return kit;
}

/** What a kit read without a sync reports: accepted templates with no Test release, dropped events. */
export async function kitExtras(ctx: ServiceContext, live: ScanningSessionRow): Promise<KitExtras> {
  const admits = admitsOf(live);
  const { unmirrored } = await releasedSplit(ctx, live.org_id, admits);
  return { unmirrored, dropped: (admits?.eventIds.length ?? 0) > 0 };
}

export async function getPracticeKit(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string | null,
): Promise<PracticeKit> {
  return kitView(ctx, await liveKit(ctx, live), await kitExtras(ctx, live), staffId);
}

/**
 * Server-only: the scan code of each current kit pass, for the printed practice pack (prints module).
 * Codes never leave through the API; the kit view carries salted digests instead. With no person the
 * per-person personas come from their print passes, which no claim or reset ever touches.
 */
export async function practicePrintCodes(
  ctx: ServiceContext,
  orgId: string,
  liveSessionId: string,
  staffId: string | null,
) {
  const kit = await kitRow(ctx.env.DB, orgId, liveSessionId);
  if (!kit) throw noKit();
  if (!kit.template_id) return [];
  const rows = [
    ...(await currentPasses(ctx.env.DB, orgId, liveSessionId, kit.template_id, staffId)),
    ...(staffId === null
      ? await printPasses(ctx.env.DB, orgId, liveSessionId, kit.template_id)
      : []),
  ];
  return (await withCodes(ctx, orgId, rows)).flatMap((r) =>
    r.code === null
      ? []
      : [
          {
            passId: r.pass_id,
            personaId: r.persona_id,
            staffId: r.staff_id,
            scanCode: r.code,
          },
        ],
  );
}

export async function practiceHistory(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string,
) {
  const db = ctx.env.DB;
  const kit = await liveKit(ctx, live);
  if (!(await staffExists(db, live.org_id, staffId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const [rows, resets] = await Promise.all([
    practiceScans(db, live.org_id, kit.test_session_id, staffId, 200),
    resetCount(db, live.org_id, live.id, staffId),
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
