import { OrgBrandingSchema } from '../../../shared/contracts/orgs.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import { omitRoutingSettings } from '../../../shared/contracts/scan-customer-display.ts';
import { ScanBrandingSchema, type ScanSession } from '../../../shared/contracts/scan-session.ts';
import { knownEmail } from '../../../shared/email.ts';
import { identifyOf } from '../../../shared/scan-defaults.ts';
import {
  isMonitorRole,
  isScreenRole,
  isStaffDeviceRole,
  typeOf,
} from '../../../shared/scan-roles.ts';
import { UnavailableError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanLogoOf } from '../orgs/brand.ts';
import { getOrgSettings, orgSettingsStmtIfCold, primeOrgSettings } from '../settings/service.ts';
import { scannerNoticesOf, scannerNoticesStmt } from '../status/scanner-notices.ts';
import { planCounts } from './counts.ts';
import { snapshotCredentialEnv } from './credential-input.ts';
import { isCustomerScreen, shownForScreen } from './customer-screen-settings.ts';
import type { ScanActor } from './guard.ts';
import { helpAvailable, helpDeviceMayRaise } from './help-available.ts';
import { mayReadNotes } from './history-scope.ts';
import { mayIdentify } from './identify-scope.ts';
import { sealKeyFor } from './offline-seal.ts';
import { undoWindowMinutes } from './outcome.ts';
import { managersStmt } from './repo-counts.ts';
import { pausedByOf } from './repo-device-pause.ts';
import { readStaffEnded } from './repo-device-staff.ts';
import { sealKeyStmt } from './repo-offline-seal.ts';
import { scanAuthorizedStmt, scanReadAuthority, scanReadFence } from './repo-read-authority.ts';
import {
  orgBrandingStmt,
  orgNameStmt,
  STAFF_ROSTER_LIMIT,
  staffListStmt,
  userNameStmt,
} from './repo-session.ts';
import { linkedScannersOf, linkedScannersStmt } from './repo-session-linked.ts';
import type { SessionReadAuthority } from './scanning-session-dto.ts';
import { scanSessionCountAuthority, scanWorkspace } from './scanning-workspace.ts';
import {
  cloneObservedScanActor,
  observedScanningSession,
} from './scanning-workspace-observation.ts';
import { screenInfoOf } from './screen-info.ts';
import { shownSettings } from './session-settings.ts';
import { authorityLost, stateOf } from './session-state.ts';
import { FORMATS, templatesOf } from './session-templates.ts';
import { assuranceOf, cameraDefaultOf } from './staff-binding.ts';
import { staffScope } from './staff-usable.ts';

export async function buildSession(
  context: ServiceContext,
  sourceActor: ScanActor,
  dayStart?: number,
): Promise<ScanSession> {
  const ctx = { ...context, env: snapshotCredentialEnv(context.env) };
  const actor = cloneObservedScanActor(sourceActor);
  return sessionFor(ctx, actor, dayStart, scanSessionCountAuthority(actor));
}

async function sessionFor(
  ctx: ServiceContext,
  sourceActor: ScanActor,
  dayStart: number | undefined,
  countAuthority: SessionReadAuthority,
): Promise<ScanSession> {
  let actor = sourceActor;
  const scopedTemplates = actor.invalidScannerScope ? null : await templatesOf(ctx, actor);
  if (scopedTemplates === null) {
    const settings = { ...actor.settings, acceptAllTemplates: false, defaultActionId: null };
    delete settings.checkIn;
    delete settings.direction;
    actor = {
      ...actor,
      invalidScannerScope: true,
      event: null,
      templateIds: [],
      timeZone: actor.scanner?.timeZone ?? actor.timeZone,
      settings,
    };
  } else if (scopedTemplates.legacy.length > 0 && actor.settings.acceptAllTemplates)
    actor = { ...actor, settings: { ...actor.settings, acceptAllTemplates: false } };
  const screen = actor.scanner && !isStaffDeviceRole(actor.scanner.deviceRole);
  if (screen) actor = { ...actor, event: null, templateIds: [], staff: null };
  const templates = screen ? [] : (scopedTemplates?.templates ?? []);
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const resetRequired = actor.staff?.pinResetRequired === true;
  const staffEnded =
    !actor.staff && actor.scanner ? await readStaffEnded(ctx.env.DB, actor.scanner.id) : null;
  const pausedBy = actor.scanner
    ? await pausedByOf(db, actor.orgId, actor.mode, actor.scanner.id)
    : null;
  // The cache write is under the strict fence: a paused or staffless actor reads but never fills.
  const counts =
    scopedTemplates === null
      ? null
      : planCounts(
          ctx,
          actor,
          dayStart,
          sourceActor,
          scanReadFence(scanReadAuthority(sourceActor, { now })),
        );
  const listStaff =
    scopedTemplates !== null &&
    isStaffDeviceRole(actor.scanner?.deviceRole) &&
    actor.principal === 'scanner' &&
    actor.settings.staffSignIn;
  const peopleStmt =
    actor.principal === 'admin'
      ? userNameStmt(db, actor.actor.id)
      : listStaff
        ? staffListStmt(db, actor.orgId, staffScope(actor.mode, actor.scanner?.id))
        : null;
  // Same batch, no added trip, so a failing notices query fails the session: the incident-notes migration test pins
  // the schema. Guest-facing devices (customer, kiosk, display) never get notices.
  const wantsNotices =
    actor.principal === 'admin' ||
    (actor.scanner?.kind !== 'display' &&
      (isStaffDeviceRole(actor.scanner?.deviceRole) || isMonitorRole(actor.scanner?.deviceRole)));
  const sealStmt =
    actor.scanner?.kind === 'device' && actor.principal === 'scanner' && !actor.apiKeyId
      ? sealKeyStmt(db, actor.scanner.id)
      : null;
  const linkedStmt =
    actor.scanner &&
    actor.principal === 'scanner' &&
    typeOf(actor.scanner.deviceRole, observedScanningSession(actor)?.device.surface) === 'operator'
      ? linkedScannersStmt(db, actor.orgId, actor.mode, actor.scanner.id)
      : null;
  const helpStmt = helpDeviceMayRaise(actor)
    ? managersStmt(db, actor.orgId, staffScope(actor.mode, actor.scanner?.id), true)
    : null;
  // The org's note chips ride the batch (last) when its settings are cold; only staff who read notes get them.
  // A customer screen always reads them in the batch (no extra trip): a refetch after another isolate's write must not see cached defaults.
  const customerScreen =
    actor.scanner !== null && isCustomerScreen(actor.scanner.deviceRole, actor.settings);
  const wantsOrg = mayReadNotes(actor, now) || customerScreen;
  const suggestStmt = wantsOrg ? orgSettingsStmtIfCold(ctx, actor.orgId, customerScreen) : null;
  // One batch; each optional statement's result index is taken as it is added, never counted by hand.
  const statements = [
    scanAuthorizedStmt(db, countAuthority.at(now)),
    orgNameStmt(db, actor.orgId),
    orgBrandingStmt(db, actor.orgId),
  ];
  const slot = (statement: (typeof statements)[number] | null) =>
    statement ? statements.push(statement) - 1 : -1;
  const noticesAt = slot(wantsNotices ? scannerNoticesStmt(db, actor.orgId) : null);
  const sealAt = slot(sealStmt);
  const peopleAt = slot(peopleStmt);
  const countsAt = statements.length;
  statements.push(...(counts?.stmts ?? []));
  const linkedAt = slot(linkedStmt);
  const helpAt = slot(helpStmt);
  const suggestAt = slot(suggestStmt);
  const [results, undoWindow, nfcOn, screenInfo] = await Promise.all([
    db.batch(statements),
    undoWindowMinutes(ctx),
    entitledIn(ctx, actor.orgId, 'nfc', actor.mode, 'basic'),
    // Customer and monitor screens only: a staff device or a kiosk read keeps its trips.
    isScreenRole(actor.scanner?.deviceRole) && scopedTemplates !== null
      ? screenInfoOf(ctx, sourceActor)
      : undefined,
  ]);
  if ((results[0]?.results?.[0] as { authorized?: number } | undefined)?.authorized !== 1)
    throw await authorityLost(ctx, sourceActor);
  const orgName = (results[1]?.results?.[0] as { name: string } | undefined)?.name ?? '';
  const storedBranding = OrgBrandingSchema.parse(
    JSON.parse((results[2]?.results?.[0] as { branding?: string } | undefined)?.branding ?? '{}'),
  );
  const branding = ScanBrandingSchema.parse({
    accent: storedBranding.accent ?? null,
    logo: scanLogoOf(storedBranding)?.image ?? null,
  });
  const storedSeal = sealStmt
    ? ((results[sealAt]?.results?.[0] as { kid: string; spki: string } | undefined) ?? null)
    : null;
  const peopleRows = peopleStmt ? (results[peopleAt]?.results ?? []) : [];
  const countResults = results.slice(countsAt, countsAt + (counts?.stmts.length ?? 0));
  const suggestResult = suggestStmt ? results[suggestAt] : undefined;
  if (suggestResult) primeOrgSettings(ctx, actor.orgId, suggestResult);
  const shown = await shownForScreen(ctx, actor);
  const notices = wantsNotices ? scannerNoticesOf(ctx.log, actor.orgId, results[noticesAt]) : [];
  const noteSuggestions = mayReadNotes(actor, now)
    ? (await getOrgSettings(ctx, actor.orgId))['scan.noteSuggestions']
    : [];
  if (counts) {
    const today = (countResults[0]?.results?.[0] as { n?: unknown } | undefined)?.n;
    const managers = (countResults[1]?.results?.[0] as { has?: unknown } | undefined)?.has;
    const totals = countResults[2]?.results?.[0] as
      | { arrived?: unknown; inside?: unknown }
      | undefined;
    const expected =
      (countResults[3]?.results?.[0] as { n?: unknown } | undefined)?.n ??
      (countResults[4]?.results?.[0] as { n?: unknown } | undefined)?.n;
    if (
      typeof today !== 'number' ||
      !Number.isSafeInteger(today) ||
      today < 0 ||
      (managers !== 0 && managers !== 1) ||
      (actor.event &&
        (!totals ||
          typeof totals.arrived !== 'number' ||
          !Number.isSafeInteger(totals.arrived) ||
          totals.arrived < 0 ||
          typeof totals.inside !== 'number' ||
          !Number.isSafeInteger(totals.inside) ||
          totals.inside < 0 ||
          typeof expected !== 'number' ||
          !Number.isSafeInteger(expected) ||
          expected < 0))
    )
      throw new UnavailableError('Scanning counts are unavailable.', 'SCAN_COUNTS_UNAVAILABLE');
  }
  const read = counts
    ? await counts.read(countResults)
    : { counts: { today: 0, event: null, asOf: 0, configRev: 0 }, approvals: false };
  const formats = actor.settings.acceptAllTemplates
    ? Object.values(FORMATS)
    : [...new Set(templates.flatMap((t) => t.formats))];
  const allStaff = peopleRows as { id: string; name: string; role: ScanRole | null }[];
  const staffRows = allStaff
    .slice(0, STAFF_ROSTER_LIMIT)
    .map(({ id, name, role }) => ({ id, name, ...(role ? { role } : {}) }));
  const staffTruncated = listStaff && allStaff.length > STAFF_ROSTER_LIMIT;
  if (staffTruncated)
    ctx.log.warn('scan.roster_truncated', { orgId: actor.orgId, code: 'SCAN_ROSTER_TRUNCATED' });
  const event = actor.event;
  const offlineSeal =
    sealStmt && actor.scanner
      ? await sealKeyFor(
          ctx,
          { id: actor.scanner.id, orgId: actor.orgId, mode: actor.mode },
          storedSeal,
        )
      : null;
  const user = peopleRows[0] as { name: string | null; primary_email: string } | undefined;
  const linked = linkedStmt ? linkedScannersOf(results[linkedAt]?.results ?? [], now) : [];
  const responders = (results[helpAt]?.results?.[0] as { has?: number } | undefined)?.has === 1;
  const help = { available: helpStmt ? await helpAvailable(ctx, actor, responders) : false };
  const workspace =
    scopedTemplates === null ? null : await scanWorkspace(ctx, actor, countAuthority);
  return {
    workspace,
    ...(offlineSeal ? { offlineSeal } : {}),
    principal: actor.principal,
    branding,
    ...(pausedBy ? { pausedBy } : {}),
    state: stateOf(ctx, actor),
    scanner: actor.scanner
      ? {
          id: actor.scanner.id,
          name: actor.scanner.name,
          kind: actor.scanner.kind,
          deviceRole: actor.scanner.deviceRole,
          mode: actor.mode,
          orgId: actor.orgId,
          orgName,
          timeZone: actor.timeZone,
          settings: shownSettings(screen ? omitRoutingSettings(shown) : shown),
        }
      : null,
    admin:
      actor.principal === 'admin'
        ? {
            name: user?.name ?? knownEmail(user?.primary_email) ?? 'Admin',
            orgs: [{ id: actor.orgId, name: orgName }],
          }
        : null,
    event: event
      ? {
          id: event.id,
          name: event.name,
          opensAt: event.opensAt,
          closesAt: event.closesAt,
          timeZone: event.timeZone,
          reentry: event.reentry,
          note: event.note,
        }
      : null,
    templates,
    ...(screenInfo ? { screenInfo } : {}),
    formats,
    staff: actor.staff
      ? {
          id: actor.staff.id,
          name: actor.staff.name,
          role: actor.staff.role,
          ...(resetRequired ? { pinResetRequired: true as const } : {}),
          ...cameraDefaultOf(actor.staff),
          ...assuranceOf(actor.scanner, actor.staff.level, now),
        }
      : null,
    ...(staffEnded ? { staffEnded } : {}),
    staffList: listStaff ? staffRows : null,
    ...(staffTruncated ? { staffTruncated: true } : {}),
    approvals: read.approvals,
    help,
    csrfToken: null,
    undoWindowMinutes: undoWindow,
    counts: read.counts,
    ...(notices.length > 0 ? { notices } : {}),
    inputs: { nfc: nfcOn, externalReaders: nfcOn },
    ...(linked.length ? { linked: linked.map((d) => ({ ...d, role: 'scanner' as const })) } : {}),
    ...(mayIdentify(actor)
      ? {
          identify: {
            allowed: true as const,
            start:
              identifyOf(actor.settings) === 'default'
                ? ('identify' as const)
                : ('check_in' as const),
          },
        }
      : {}),
    ...(noteSuggestions.length > 0 ? { noteSuggestions } : {}),
  };
}
