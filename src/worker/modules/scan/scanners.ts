import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import {
  type CreateScannerSchema,
  ScannerSettingsSchema,
  type UpdateScannerSchema,
} from '../../../shared/contracts/index.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgIsActive } from '../orgs/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { admitsJson } from './admits.ts';
import { ruleChanges, settingsChanges, sortedIds } from './audit-changes.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { assertIdentifySave } from './identify-save.ts';
import { credentialKeyOf } from './key-credentials.ts';
import { assertStandaloneSession } from './legacy-session.ts';
import { kickScreen } from './live.ts';
import { createPairing, hashPairCode, newPairCode, PAIR_TTL_MS } from './pairing.ts';
import { TERMINAL_TTL_MS } from './pairing-token.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  createdByOf,
  eventsOpen,
  scannerEpoch,
  scopeTemplatesUsable,
  sessionEpoch,
  templatesUsable,
} from './repo-admin-grant.ts';
import { addScannerTemplates, replaceScannerTemplates } from './repo-admin-unguarded.ts';
import { addScannerPatchSessionSync } from './repo-scanner-configuration-sync.ts';
import { addScannerInsert, addScannerPatch, scannerSlot } from './repo-scanners.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionForDevice } from './repo-scanning-sessions.ts';
import { ruleSaveChecks } from './rules-gate.ts';
import { nameTaken } from './scanner-name.ts';
import { checkAccepts, requireScannerSettings } from './scanner-validation.ts';
import { loadScanner, scannerView } from './scanner-views.ts';
import { addEnrollment } from './scanning-enrollment.ts';
import { assertWritable } from './scanning-session-fence.ts';
import { storedHistoryZone } from './session-zones.ts';
import { applySettingsPatch } from './settings-patch.ts';

/** A scanner edit that lost a race answers 409 and the console refetches (no unpairing). */
export const SCANNER_CODES = { config: 'SCANNER_CHANGED', lineage: 'SCANNER_CHANGED' } as const;

export async function createScanner(
  ctx: ServiceContext,
  userId: string,
  mode: Mode,
  input: z.infer<typeof CreateScannerSchema>,
  origin: string,
  authority: TenantPassWrite,
  ip: string | null = null,
  /** Called right after the commit: what follows reads, and a failure there keeps a code's charge. */
  committed: () => void = () => {},
) {
  const db = ctx.env.DB;
  if (!(await orgIsActive(db, input.orgId)))
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  const accepts = await checkAccepts(ctx, input.orgId, mode, input.accepts);
  const settings = ScannerSettingsSchema.parse({ ...DEFAULT_SETTINGS, ...input.settings });
  if (settings.checkIn?.eventId)
    await checkAccepts(ctx, input.orgId, mode, { eventId: settings.checkIn.eventId });
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  // A `scanning:admin` key gets a device's code in the same batch; a write key gets none.
  const key = authority.kind === 'api_key';
  const issue = key && authority.scope === 'scanning:admin' && input.kind === 'device';
  if (issue) credentialKeyOf(authority, input.orgId, userId, 'scanning:admin');
  const code = issue ? newPairCode() : null;
  const pair =
    code === null
      ? null
      : { hash: await hashPairCode(ctx.env, code), expiresAt: now + PAIR_TTL_MS };
  const g = adminGrant(
    ctx,
    'org_mode.scan.scanner.create',
    userId,
    authority,
    input.orgId,
    [
      scannerSlot(),
      ...eventsOpen([accepts.eventId, settings.checkIn?.eventId]),
      ...templatesUsable(accepts.templateIds),
      ...ruleSaveChecks(DEFAULT_SETTINGS, settings),
    ],
    SCANNER_CODES,
    id,
  );
  addScannerInsert(g, {
    id,
    kind: input.kind,
    name: input.name,
    eventId: accepts.eventId,
    settings: JSON.stringify(settings),
    timeZone: input.timeZone,
    expiresAt: input.kind === 'terminal' ? now + TERMINAL_TTL_MS : null,
    createdBy: createdByOf(authority, userId),
    now,
    ...(pair ? { pair } : {}),
  });
  addScannerTemplates(g, id, accepts.templateIds);
  addEnrollment(
    ctx,
    g,
    id,
    createdByOf(authority, userId),
    { ...input, deviceRole: 'scan' },
    settings,
  );
  g.add(
    audited(g, ctx, {
      orgId: input.orgId,
      ...adminActorOf(authority, userId, ip),
      action: 'scanner.create',
      targetType: 'scanner',
      targetId: id,
      detail: { kind: input.kind, mode, accepts: accepts.eventId ? 'event' : 'templates' },
    }),
  );
  if (pair)
    g.add(
      audited(g, ctx, {
        orgId: input.orgId,
        ...adminActorOf(authority, userId, ip),
        action: 'scanner.pairing_create',
        targetType: 'scanner',
        targetId: id,
        detail: { expiresAt: pair.expiresAt },
      }),
    );
  try {
    await g.commit();
  } catch (error) {
    nameTaken(error);
  }
  committed();
  const pairing =
    code !== null && pair
      ? { code, url: `${origin}/scan#pair=${code}`, expiresAt: pair.expiresAt }
      : key || input.kind !== 'device'
        ? null
        : await createPairing(
            ctx,
            userId,
            await loadScanner(ctx, id),
            origin,
            authority,
            false,
            ip,
          );
  return { ...(await scannerView(ctx, id)), pairing };
}

export async function updateScanner(
  ctx: ServiceContext,
  userId: string,
  id: string,
  input: z.infer<typeof UpdateScannerSchema>,
  authority: TenantPassWrite,
) {
  const db = ctx.env.DB;
  const row = await loadScanner(ctx, id, authority.mode);
  await assertStandaloneSession(ctx, row.orgId, id);
  const [device, parent] = await Promise.all([
    scanningDeviceRow(db, row.orgId, id),
    scanningSessionForDevice(db, row.orgId, id),
  ]);
  if (!!device !== !!parent || (parent && parent.id !== id))
    throw new ConflictError(
      'This scanner changed. Reload its settings and try again.',
      'SCANNER_CHANGED',
    );
  if (parent) assertWritable(parent);
  assertIdentifySave(row.deviceRole, input.settings?.identify);
  const accepts = input.accepts
    ? await checkAccepts(ctx, row.orgId, row.mode, input.accepts, row.templateIds)
    : null;
  const settings =
    input.settings !== undefined || accepts
      ? ScannerSettingsSchema.parse({
          ...applySettingsPatch(requireScannerSettings(row.settings), input.settings),
          ...(accepts ? { acceptAllTemplates: false } : {}),
        })
      : null;
  const parentSettings =
    parent && settings
      ? ScannerSettingsSchema.parse({
          ...applySettingsPatch(requireScannerSettings(parent.settings), input.settings),
          ...(accepts ? { acceptAllTemplates: false } : {}),
        })
      : null;
  if (input.settings?.checkIn?.eventId)
    await checkAccepts(ctx, row.orgId, row.mode, { eventId: input.settings.checkIn.eventId });
  const now = ctx.clock.now();
  const g = adminGrant(
    ctx,
    'org_mode.scan.scanner.update',
    userId,
    authority,
    row.orgId,
    [
      scannerEpoch(id, row.configEpoch),
      ...(parent
        ? [
            sessionEpoch(parent.id, parent.config_epoch),
            rowIs('scanning_sessions', parent.id, { archived_at: null }, 'config'),
          ]
        : []),
      ...eventsOpen([accepts?.eventId, input.settings?.checkIn?.eventId]),
      ...scopeTemplatesUsable(accepts?.templateIds ?? [], row.templateIds),
      ...(settings ? ruleSaveChecks(requireScannerSettings(row.settings), settings) : []),
    ],
    SCANNER_CODES,
    id,
  );
  addScannerPatch(
    g,
    id,
    {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(settings ? { settings: JSON.stringify(settings) } : {}),
      ...(accepts ? { eventId: accepts.eventId } : {}),
    },
    now,
  );
  if (accepts) replaceScannerTemplates(g, id, accepts.templateIds);
  if (parent)
    addScannerPatchSessionSync(
      g,
      id,
      {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(parentSettings
          ? {
              settings: JSON.stringify({
                ...parentSettings,
                ...storedHistoryZone(parent.settings),
              }),
            }
          : {}),
        ...(accepts ? { accepts: admitsJson(accepts.admits) } : {}),
      },
      now,
    );
  g.add(
    audited(g, ctx, {
      orgId: row.orgId,
      ...adminActorOf(authority, userId),
      action: 'scanner.update',
      targetType: 'scanner',
      targetId: id,
      detail: {
        fields: [
          ...(input.name === undefined ? [] : ['name']),
          ...(input.accepts ? ['accepts'] : []),
          ...Object.keys(input.settings ?? {}).map((k) => `settings.${k}`),
        ],
        changes: ruleChanges({
          ...settingsChanges(
            requireScannerSettings(row.settings),
            settings,
            Object.keys(input.settings ?? {}),
          ),
          ...(accepts
            ? { accepts: [sortedIds(row.templateIds), sortedIds(accepts.templateIds)] }
            : {}),
        }),
      },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    nameTaken(error);
  }
  if (!isStaffDeviceRole(row.deviceRole)) await kickScreen(ctx, row.orgId, row.mode, id);
  return scannerView(ctx, id);
}
