import { acceptedCodesFor } from '../../../shared/accepted-codes.ts';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { KitPrintRequest } from '../../../shared/contracts/scan-practice.ts';
import type { Admits } from '../../../shared/contracts/scanners.ts';
import { SessionHoursSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { KIT_COPY } from '../../../shared/copy/scan-practice.ts';
import { parseColor, type Rgb } from '../../../shared/pass-view/color.ts';
import { offlineModeOf } from '../../../shared/scan-offline.ts';
import { localDate } from '../../../shared/zoned.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { orgCodesOf } from '../scan/accepted.ts';
import { storedAdmits } from '../scan/admits.ts';
import { approvalPinMode } from '../scan/approval-pin.ts';
import { undoWindowMinutes } from '../scan/outcome.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { readValidEventScopes } from '../scan/repo-scope-events.ts';
import { approverRows, eventNames, templateNames } from './repo-staff-kit.ts';
import { dataSignals } from './repo-staff-kit-signals.ts';
import { doorRows, type GreenlightMode, withGreenlight } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';
import { doorEdition } from './staff-kit-edition.ts';
import { acceptedForms } from './staff-kit-forms.ts';
import { accentOf } from './staff-kit-furniture.ts';
import { kitLogoOf } from './staff-kit-image-load.ts';
import { effectiveModules, setupSignals } from './staff-kit-signals.ts';

const hex = (c: Rgb) => `#${[c.r, c.g, c.b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;

/** A template's own pass colours as hex; either is left out when the template sets none or an unreadable one. */
function passColors(bg: string | null, fg: string | null): { bg?: string; fg?: string } {
  const b = parseColor(bg);
  const f = parseColor(fg);
  return { ...(b ? { bg: hex(b) } : {}), ...(f ? { fg: hex(f) } : {}) };
}

const WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** "18:30" as "6:30 pm". */
export function clock(hhmm: string): string {
  if (hhmm === '24:00') return 'midnight';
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

/** What the door admits: the session's templates plus its events' own, null for any pass. */
export async function acceptedTemplates(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  settings: { acceptAllTemplates?: boolean | undefined },
  admits: Admits | null,
): Promise<string[] | null> {
  // An unusable event makes the whole scope invalid (scanning-session-dto.ts), so nothing is admitted.
  const scopes = admits
    ? await readValidEventScopes(ctx.env.DB, row.org_id, row.mode, admits.eventIds)
    : [];
  if (admits === null) return settings.acceptAllTemplates === true ? null : [];
  if (scopes === null) return [];
  return [...new Set([...admits.templateIds, ...scopes.flatMap((s) => s.templateIds)])];
}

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
  const accepted = await acceptedTemplates(ctx, row, settings.data, admits);
  const [brand, undo, tpl, events, approvers, fromData, forms, logo, orgCodes, pinMode] =
    await Promise.all([
      orgBrandOf(ctx, row.org_id),
      undoWindowMinutes(ctx),
      templateNames(ctx.env.DB, row.org_id, admits?.templateIds ?? []),
      eventNames(ctx.env.DB, row.org_id, admits?.eventIds ?? []),
      approverRows(ctx.env.DB, row.org_id, settings.data.approvals === 'desk'),
      dataSignals(ctx.env.DB, row.org_id, row.mode, row.id, accepted),
      acceptedForms(ctx, row.org_id, row.mode, accepted),
      kitLogoOf(ctx, row.org_id),
      orgCodesOf(ctx, row.org_id),
      approvalPinMode(ctx.env.DB, row.org_id),
    ]);
  const modules = effectiveModules(
    req.setup,
    new Set([
      ...setupSignals({
        settings: settings.data,
        hours: row.hours,
        eventIds: admits?.eventIds ?? [],
      }),
      ...fromData,
      ...(forms.printDesign ? (['print_design_template'] as const) : []),
      ...(forms.pickup ? (['pickup_template'] as const) : []),
    ]),
  );
  const greenlight = modules.includes('approval') ? greenlightModes(fromData, pinMode) : [];
  const body = {
    templates: [
      ...tpl.map((t) => ({ name: t.name, ...passColors(t.bg, t.fg) })),
      ...events.map((name) => ({ name })),
    ],
    anyPass: admits === null && settings.data.acceptAllTemplates === true,
    forms: forms.forms,
    codes: acceptedCodesFor({ org: orgCodes, scanner: settings.data.checkIn?.acceptedCodes }).kinds,
    doorRows: withGreenlight(doorRows(settings.data, undo), greenlight),
    greenlight,
    approvers,
    offline: offlineModeOf(settings.data),
    modules,
    setup: {
      roles: req.setup.roles,
      houseRules: req.setup.houseRules,
      contacts: req.setup.contacts,
    },
  };
  const today = fmt(now, zone, { weekday: 'long', month: 'long', day: 'numeric' });
  const hours = hoursToday(row.hours, now, zone);
  const meta = {
    orgName: brand.name,
    accent: accentOf(brand.accent),
    mark: brand.mark,
    logo,
    sessionName: row.name,
    printed: fmt(now, zone, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }),
    today,
    hoursToday: hours,
    edition: doorEdition({
      body,
      name: row.name,
      org: brand.name,
      accent: brand.accent,
      mark: brand.mark,
      logo: logo?.id,
      greyscale: req.greyscale === true,
      size: req.size,
      cover: req.cover,
      motif: req.motif,
      paper: req.paper,
      hours: row.hours,
    }),
    size: req.size,
    cover: req.cover,
    motif: req.motif === 'template_art' ? motifColors(body.templates) : [],
    eyebrow: KIT_COPY.eyebrow,
  };
  return { meta, ...body };
}

function motifColors(templates: readonly { name: string; bg?: string }[]): string[] {
  return [...new Set(templates.flatMap((t) => (t.bg ? [t.bg] : [])))];
}

/** Badge sign-in when the org has staff badges, Remote always, PIN unless the org turned PINs off. */
function greenlightModes(
  signals: Iterable<string>,
  pin: Awaited<ReturnType<typeof approvalPinMode>>,
): GreenlightMode[] {
  const have = new Set(signals);
  return [
    ...(have.has('badge_signin') ? (['badge'] as const) : []),
    'remote' as const,
    ...(pin === 'never' ? [] : (['pin'] as const)),
  ];
}
