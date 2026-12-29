import type { Admits } from '../../../shared/contracts/scanners.ts';
import {
  ScanningSessionSettingsReadSchema,
  SessionHoursSchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { absentScanCode } from '../passes/scan-code-seal.ts';
import { getOrgSettings } from '../settings/service.ts';
import { admitsJson } from './admits.ts';
import { undoWindowMinutes } from './outcome.ts';
import { insertKit, kitRow, type PracticeKitRow, swapMirror, zoneIdsOf } from './repo-practice.ts';
import { type ScanningSessionRow, scanningSessionRow } from './repo-scanning-sessions.ts';
import { insertScanningSession } from './scanning-session-insert.ts';
import { applyScanningSessionUpdate } from './scanning-sessions.ts';

export interface MirrorWriter {
  userId: string;
  /** Writes the mirror session: needs scanning:manage. */
  setupAuthority: TenantPassWrite;
}

const unreadable = () =>
  new ValidationError('The scanning session settings are unreadable.', [], 'PRACTICE_SETTINGS');

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw unreadable();
  }
}

/** The mirror keeps the live settings, less the check-in event: events are bound to one mode. */
function mirrorSettings(raw: string): { value: Record<string, unknown>; dropped: boolean } {
  const { profileHistoryZoneId: _history, ...value } = parseJson(raw) as Record<string, unknown>;
  const checkIn = value.checkIn as Record<string, unknown> | undefined;
  if (!checkIn || checkIn.eventId === undefined) return { value, dropped: false };
  const { eventId: _dropped, ...rest } = checkIn;
  return { value: { ...value, checkIn: rest }, dropped: true };
}

/** A name that leaves room for the suffix inside the 80-character session name. */
const SUFFIX = ' (Practice)';
export const mirrorName = (live: string) =>
  `${live.slice(0, 80 - SUFFIX.length).trimEnd()}${SUFFIX}`;

/** What the mirror copies from the Live session, and the edition that changes when any of it does. */
export async function mirrorInputs(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  admits: Admits | null,
  released: string[],
) {
  const settings = mirrorSettings(live.settings);
  const parsedSettings = ScanningSessionSettingsReadSchema.partial().safeParse(settings.value);
  const parsedHours =
    live.hours === null ? null : SessionHoursSchema.safeParse(parseJson(live.hours));
  if (!parsedSettings.success || (parsedHours && !parsedHours.success)) throw unreadable();
  const zoneIds = await zoneIdsOf(ctx.env.DB, live.org_id, live.id);
  const accepts = admits ? { templateIds: released, eventIds: [] } : null;
  // The printed pieces also carry the brand, the date style and the undo window (§1.2).
  const org = await getOrgSettings(ctx, live.org_id);
  const printed = Object.entries(org)
    .filter(([k]) => k.startsWith('branding.') || /date|locale/i.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const edition = (
    await sha256Hex(
      JSON.stringify([
        accepts && admitsJson(accepts),
        settings.value,
        live.hours,
        live.time_zone,
        zoneIds,
        printed,
        await undoWindowMinutes(ctx),
      ]),
    )
  )
    .slice(0, 4)
    .toUpperCase();
  return {
    edition,
    dropped: settings.dropped || (admits?.eventIds.length ?? 0) > 0,
    input: {
      name: mirrorName(live.name),
      timeZone: live.time_zone,
      accepts,
      settings: parsedSettings.data,
      zoneIds,
      hours: parsedHours?.data ?? null,
    },
  };
}

type Inputs = Awaited<ReturnType<typeof mirrorInputs>>['input'];

async function createMirror(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  w: MirrorWriter,
  input: Inputs,
) {
  const id = await insertScanningSession(
    ctx,
    w.userId,
    'test',
    { orgId: live.org_id, ...input },
    w.setupAuthority,
  );
  if (live.remote_approvals === 1)
    await applyScanningSessionUpdate(
      ctx,
      w.userId,
      id,
      { remoteApprovals: true },
      w.setupAuthority,
    );
  return id;
}

const endMirror = (ctx: ServiceContext, w: MirrorWriter, id: string) =>
  applyScanningSessionUpdate(ctx, w.userId, id, { status: 'ended' }, w.setupAuthority);

/**
 * The kit row with a live mirror. A first sync creates both; when two race, the loser ends its own
 * mirror and takes the winner's kit. A mirror deleted from the console is made again.
 */
export async function ensureMirror(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  w: MirrorWriter,
  input: Inputs,
  edition: string,
): Promise<{ kit: PracticeKitRow; created: boolean }> {
  const db = ctx.env.DB;
  const existing = await kitRow(db, live.org_id, live.id);
  if (existing) {
    const mirror = await scanningSessionRow(db, live.org_id, existing.test_session_id);
    if (mirror && mirror.deleted_at === null) {
      await applyScanningSessionUpdate(
        ctx,
        w.userId,
        mirror.id,
        { ...input, status: 'active', remoteApprovals: live.remote_approvals === 1 },
        w.setupAuthority,
      );
      return { kit: existing, created: false };
    }
    const remade = await createMirror(ctx, live, w, input);
    const to = { orgId: live.org_id, liveSessionId: live.id, to: remade };
    if (await swapMirror(db, { ...to, from: existing.test_session_id })) {
      ctx.log.info('scan.practice_mirror_recreated', { orgId: live.org_id });
      return { kit: { ...existing, test_session_id: remade }, created: false };
    }
    // A concurrent sync remade it first: end this one and take theirs.
    ctx.log.info('scan.practice_kit_raced', { orgId: live.org_id, code: 'mirror' });
    await endMirror(ctx, w, remade);
    const winner = await kitRow(db, live.org_id, live.id);
    if (!winner) throw new NotFoundError('No practice kit yet.', 'PRACTICE_KIT_NOT_FOUND');
    return { kit: winner, created: false };
  }
  const testSessionId = await createMirror(ctx, live, w, input);
  const now = ctx.clock.now();
  const kit: PracticeKitRow = {
    live_session_id: live.id,
    org_id: live.org_id,
    test_session_id: testSessionId,
    template_id: null,
    not_found_code: absentScanCode(ctx),
    code_salt: ctx.ids.token(),
    edition,
    synced_at: now,
  };
  try {
    await insertKit(db, { ...kit, created_at: now });
    return { kit, created: true };
  } catch (e) {
    if (classifyD1Error(e)?.kind !== 'unique') throw e;
    ctx.log.info('scan.practice_kit_raced', { orgId: live.org_id, code: 'unique' });
    await endMirror(ctx, w, testSessionId);
    const winner = await kitRow(db, live.org_id, live.id);
    if (!winner) throw e;
    return { kit: winner, created: false };
  }
}
