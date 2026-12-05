import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { KitPrintRequest, TrainingModuleId } from '../../../shared/contracts/scan-practice.ts';
import { SessionHoursSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { KIT_COPY } from '../../../shared/copy/scan-practice.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { localDate } from '../../../shared/zoned.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { storedAdmits } from '../scan/admits.ts';
import { undoWindowMinutes } from '../scan/outcome.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { approverRows, eventNames, templateNames } from './repo-staff-kit.ts';
import { doorRows } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';
import { editionOf } from './staff-kit-edition.ts';
import { accentOf } from './staff-kit-furniture.ts';

/** Preset modules, plus the ones switched on by hand, minus the ones switched off. */
export function effectiveModules(setup: KitPrintRequest['setup']): TrainingModuleId[] {
  const set = new Set<TrainingModuleId>([
    ...PRESET_BY_ID[setup.preset].modules,
    ...setup.modulesOn,
  ]);
  for (const m of setup.modulesOff) set.delete(m);
  return [...set];
}

const WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** "18:30" as "6:30 pm". */
function clock(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** Today's opening spans in the session's zone, as "6 pm to 11 pm"; null when the session has no hours or is closed today. */
export function hoursToday(raw: string | null, now: number, zone: string): string | null {
  if (!raw) return null;
  let parsed: ReturnType<typeof SessionHoursSchema.safeParse>;
  try {
    parsed = SessionHoursSchema.safeParse(JSON.parse(raw));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const day = localDate(now, zone);
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: zone })
    .format(now)
    .slice(0, 3)
    .toLowerCase();
  const key = WEEKDAY.find((d) => d === weekday);
  const spans = parsed.data.dates?.[day] ?? (key ? parsed.data[key] : undefined);
  if (!spans || spans.length === 0) return null;
  return spans.map((s) => `${clock(s.slice(0, 5))} to ${clock(s.slice(6))}`).join(', ');
}

const fmt = (ms: number, zone: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...o, timeZone: zone }).format(ms);

/** Everything the Door guide prints for a session, from the session row, the org and the request. Dates are in the session's zone. */
export async function loadDoorInput(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  req: KitPrintRequest,
): Promise<DoorInput> {
  const settings = ScannerSettingsSchema.safeParse(JSON.parse(row.settings));
  if (!settings.success) throw new ValidationError('The session settings cannot be read.');
  const admits = storedAdmits(row.accepts);
  if (admits === undefined) throw new ValidationError('The session accepts cannot be read.');
  const zone = row.time_zone;
  const now = ctx.clock.now();
  const [brand, undo, tpl, events, approvers] = await Promise.all([
    orgBrandOf(ctx, row.org_id),
    undoWindowMinutes(ctx),
    templateNames(ctx.env.DB, row.org_id, admits?.templateIds ?? []),
    eventNames(ctx.env.DB, row.org_id, admits?.eventIds ?? []),
    approverRows(ctx.env.DB, row.org_id, settings.data.approvals === 'desk'),
  ]);
  const body = {
    templates: [...tpl.map((t) => t.name), ...events],
    anyPass: admits === null && settings.data.acceptAllTemplates === true,
    doorRows: doorRows(settings.data, undo),
    approvers,
    modules: effectiveModules(req.setup),
    setup: {
      roles: req.setup.roles,
      houseRules: req.setup.houseRules,
      contacts: req.setup.contacts,
    },
  };
  const meta = {
    orgName: brand.name,
    accent: accentOf(brand.accent),
    mark: brand.mark,
    sessionName: row.name,
    printed: fmt(now, zone, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }),
    today: fmt(now, zone, { weekday: 'long', month: 'long', day: 'numeric' }),
    hoursToday: hoursToday(row.hours, now, zone),
    edition: editionOf({
      body,
      name: row.name,
      org: brand.name,
      accent: brand.accent,
      size: req.size,
      cover: req.cover,
      paper: req.paper,
    }),
    size: req.size,
    cover: req.cover,
    eyebrow: KIT_COPY.eyebrow,
  };
  return { meta, ...body };
}
