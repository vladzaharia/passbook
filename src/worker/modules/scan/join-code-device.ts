import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import { JOIN_CODE_PURPOSE, JOIN_CODE_TABLES } from '../../platform/authority-join-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deviceLabel } from './dto-console.ts';
import { type NewCredential, withCredential } from './pairing-token.ts';
import { audited } from './repo-admin-grant.ts';
import { addSpareClaim, type JoinCodeRow } from './repo-join-codes.ts';
import { scannerSlot } from './repo-scanners.ts';
import { sessionRoomCheck } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

/** What a join writes against: the live code, its door, the settings a new row starts with, and the caller. */
export interface JoinDoor {
  hit: JoinCodeRow;
  session: ScanningSessionRow;
  settings: string;
  ip: string | null;
  agent: string | undefined;
}

/** Internal: the spare row was paired by someone else first. The join moves to the next row. */
const SPARE_TAKEN = 'GRANT_JOIN_SPARE_TAKEN';

const newGrant = (ctx: ServiceContext, d: JoinDoor, target: string, checks: Check[]) =>
  grant(ctx, {
    purpose: JOIN_CODE_PURPOSE,
    principal: {
      kind: 'join_code',
      codeId: d.hit.id,
      orgId: d.hit.org_id,
      sessionId: d.session.id,
      mode: d.session.mode,
    },
    target,
    tables: [...JOIN_CODE_TABLES],
    checks: [
      rowIs(
        'scanning_sessions',
        d.session.id,
        { status: 'active', config_epoch: d.session.config_epoch },
        'actor',
      ),
      ...checks,
    ],
    // Internal codes: the caller answers the uniform error, or moves to the next row.
    codes: { actor: 'GRANT_JOIN_CODE_NONE', lineage: SPARE_TAKEN },
  });

const auditJoin = (
  g: ReturnType<typeof newGrant>,
  ctx: ServiceContext,
  d: JoinDoor,
  target: string,
  reused: boolean,
) =>
  g.add(
    audited(g, ctx, {
      orgId: d.session.org_id,
      actorType: 'system',
      action: 'scan.device.join',
      targetType: 'scanner',
      targetId: target,
      detail: { sessionId: d.session.id, codeId: d.hit.id, family: d.hit.family, reused },
      ipPrefix: d.ip,
    }),
  );

/**
 * Pairs the device onto an unpaired Scanner row the door already has. It takes no new slot, so a full
 * plan still joins; it revokes nothing and keeps the row's name and settings. Null when another device
 * got the row first.
 */
export async function claimSpare(
  ctx: ServiceContext,
  d: JoinDoor,
  spare: string,
): Promise<NewCredential | null> {
  try {
    return await withCredential(ctx, 'device', deviceLabel(d.agent), async (c) => {
      const g = newGrant(ctx, d, spare, []);
      addSpareClaim(g, spare, c);
      auditJoin(g, ctx, d, spare, true);
      await grantedBatchWith(ctx.env.DB, [g], []);
      return c;
    });
  } catch (error) {
    if ((error as { code?: string }).code === SPARE_TAKEN) return null;
    throw error;
  }
}

/** Adds a new Scanner row at the door and pairs it: a plan slot and a seat in the door are needed. */
export async function insertDevice(
  ctx: ServiceContext,
  d: JoinDoor,
  target: string,
): Promise<NewCredential> {
  const deviceKey = ctx.ids.id();
  return withCredential(ctx, 'device', deviceLabel(d.agent), async (c) => {
    const g = newGrant(ctx, d, target, [scannerSlot(1), sessionRoomCheck(d.session.id, 1)]);
    const cols = {
      token_prefix: c.tokenPrefix,
      token_hash: c.tokenHash,
      csrf_secret: c.csrfSecret,
      paired_at: c.now,
      paired_label: c.label,
      expires_at: c.expiresAt,
      last_seen_at: c.now,
      contact_at: c.now,
    };
    g.insertSelect(
      'scanners',
      [
        'id',
        'kind',
        'device_role',
        'name',
        'settings',
        'time_zone',
        'created_at',
        'updated_at',
        ...Object.keys(cols),
      ],
      [
        target,
        'device',
        'scan',
        `${d.session.name.slice(0, 31)} · ${target.slice(-6)}`,
        d.settings,
        d.session.time_zone,
        c.now,
        c.now,
        ...Object.values(cols),
      ],
    );
    g.insertSelect(
      'scanning_devices',
      ['scanner_id', 'session_id', 'device_key', 'surface', 'effective_surface'],
      [target, d.session.id, deviceKey, 'phone', 'phone'],
    );
    auditJoin(g, ctx, d, target, false);
    await grantedBatchWith(ctx.env.DB, [g], []);
    return c;
  });
}
