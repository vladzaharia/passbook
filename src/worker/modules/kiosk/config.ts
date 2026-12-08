import type { KioskAgreementText } from '../../../shared/contracts/scan-agreements.ts';
import { type KioskConfig, KioskConfigSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { SessionHoursSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { typeView } from '../../../shared/scan-device-types.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { AppError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scannerEpochsOf } from '../scan/repo-device.ts';
import { readerEpochOf } from '../scan/repo-scanning-devices.ts';
import { scanningSessionForDevice } from '../scan/repo-scanning-sessions.ts';
import { agreementById, currentVersions } from '../scan-agreements/repo.ts';
import { kioskScreenInfo } from './config-screen.ts';
import { kioskSettingsOf } from './lookup-gate.ts';

/** The words a guest signs now: each agreement of this org and mode with a published version, never an archived one. */
export async function agreementTexts(
  ctx: ServiceContext,
  actor: ScanActor,
  ids: readonly string[],
): Promise<KioskAgreementText[]> {
  const db = ctx.env.DB;
  const rows = await Promise.all(ids.map((id) => agreementById(db, id)));
  const live = rows.filter(
    (a) => a && a.orgId === actor.orgId && a.mode === actor.mode && a.archivedAt === null,
  );
  const versions = await currentVersions(
    db,
    live.flatMap((a) => (a ? [a.id] : [])),
  );
  return live.flatMap((a) => {
    const v = a && versions.get(a.id);
    return a && v
      ? [
          {
            agreementId: a.id,
            versionId: v.id,
            kind: a.kind,
            title: v.title,
            body: v.body,
            minors: a.minors,
          },
        ]
      : [];
  });
}

/** The session's hours, for a kiosk with none of its own; null (always open) when the device has no session row. */
async function sessionHours(ctx: ServiceContext, actor: ScanActor): Promise<KioskConfig['hours']> {
  const session = await scanningSessionForDevice(ctx.env.DB, actor.orgId, actor.scanner?.id ?? '');
  if (!session?.hours) return null;
  try {
    const parsed = SessionHoursSchema.safeParse(JSON.parse(session.hours));
    if (parsed.success) return parsed.data;
  } catch {
    // Falls through to the log below: bad hours leave the kiosk always open.
  }
  ctx.log.error('kiosk.config.session_hours_invalid', {
    orgId: actor.orgId,
    code: 'KIOSK_SESSION_HOURS_INVALID',
  });
  return null;
}

/** Everything the kiosk screen needs to run: its settings under the plan it has now (K-D3, K-D20). */
export async function kioskConfig(ctx: ServiceContext, actor: ScanActor): Promise<KioskConfig> {
  const scanner = actor.scanner;
  const settings = kioskSettingsOf(actor);
  if (!scanner || !settings)
    throw new AppError('KIOSK_SETTINGS_INVALID', 422, 'This Lobby is not set up.');
  const { orgId, mode } = actor;
  const [walkInPlan, approvals, entitlements, hours] = await Promise.all([
    entitledIn(ctx, orgId, 'scanning.kioskWalkIn', mode),
    entitledIn(ctx, orgId, 'scanning.approvals', mode),
    entitlementsOf(ctx, orgId),
    settings.hours ? Promise.resolve(settings.hours) : sessionHours(ctx, actor),
  ]);
  const texts =
    walkInPlan && settings.walkIn
      ? await agreementTexts(ctx, actor, settings.walkIn.agreementIds)
      : [];
  // An agreement that cannot be accepted (archived, unpublished, gone) would send every guest to the desk after the form.
  const unavailable = texts.length !== (settings.walkIn?.agreementIds.length ?? 0);
  if (walkInPlan && settings.walkIn && unavailable)
    ctx.log.warn('kiosk.walk_in.agreement_unavailable', {
      orgId,
      scannerId: scanner.id,
      code: 'KIOSK_AGREEMENT_UNAVAILABLE',
    });
  const walkIn =
    walkInPlan && settings.walkIn && !unavailable
      ? { fields: settings.walkIn.fields, handoff: settings.walkIn.handoff, agreements: texts }
      : null;
  const screen = await kioskScreenInfo(ctx, actor);
  return KioskConfigSchema.parse({
    name: scanner.name,
    mode,
    timeZone: scanner.timeZone,
    configEpoch: scannerEpochsOf(scanner).config,
    entries: { ...settings.entries, walkIn: settings.entries.walkIn && walkIn !== null },
    findMeKinds: settings.findMeKinds,
    direction: settings.direction,
    hours,
    staffedHours: settings.staffedHours,
    idle: settings.idle,
    help: settings.help,
    walkIn,
    hostPicker: walkIn?.fields.some((f) => f.key === 'visiting') ?? false,
    helpConnected: mode === 'test' || approvals,
    nfcReader: settings.nfcReader,
    sound: settings.sound,
    ...(settings.brightness ? { brightness: settings.brightness } : {}),
    readerEpoch: await readerEpochOf(ctx.env.DB, actor.orgId, scanner.id),
    type: 'kiosk',
    view: typeView('kiosk', entitlements, mode),
    ...(screen ? { screen } : {}),
  });
}
