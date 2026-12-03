import type { z } from 'zod';
import type { KioskWalkInSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { inputFields } from '../../../shared/issuing/fields.ts';
import { dayRange, localDate } from '../../../shared/zoned.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { scanningSessionForDevice } from '../scan/repo-scanning-sessions.ts';
import { sessionWindow } from '../scan/session-hours.ts';
import { getVersion } from '../templates/repo.ts';

type Body = z.infer<typeof KioskWalkInSchema>;

const canon = (k: string) => k.toLowerCase().replace(/[^a-z]/g, '');
const KEYS = {
  first: ['firstname', 'givenname'],
  last: ['lastname', 'surname', 'familyname'],
  email: ['email', 'emailaddress'],
  phone: ['phone', 'phonenumber', 'mobile'],
  company: ['company', 'organization', 'organisation'],
  visiting: ['visiting', 'host', 'hostname', 'visitinghost'],
  news: ['news', 'newsletter', 'marketing'],
  name: ['name', 'fullname', 'guestname', 'membername', 'visitorname'],
  expiry: ['expirationdate', 'validuntil', 'expires', 'expiry', 'validto', 'endsat', 'expiresat'],
} as const;

/** The end of the visit: the session's close when it has hours, else the end of the org's local day. Never UTC. */
async function visitEnd(ctx: ServiceContext, actor: ScanActor): Promise<number> {
  const now = ctx.clock.now();
  const session = await scanningSessionForDevice(ctx.env.DB, actor.orgId, actor.scanner?.id ?? '');
  const closes = session ? sessionWindow(session, now).closesAt : null;
  if (closes !== null && closes > now) return closes;
  const zone = session?.time_zone ?? (await readOrgTimeZone(ctx.env.DB, actor.orgId));
  return dayRange(localDate(now, zone), zone)[1];
}

/** The template's input for the guest: only keys the template declares, mapped by name. */
export async function walkInInput(
  ctx: ServiceContext,
  actor: ScanActor,
  templateId: string,
  version: string,
  body: Body,
  hostName: string | null,
): Promise<Record<string, unknown>> {
  const row = await getVersion(ctx.env.DB, templateId, version);
  const fields = inputFields((row?.manifest as { inputs?: unknown } | undefined)?.inputs);
  const find = (names: readonly string[]) => fields.find((f) => names.includes(canon(f.key)));
  const d = body.details;
  const out: Record<string, unknown> = {};
  const set = (names: readonly string[], value: unknown) => {
    const f = find(names);
    if (f && value !== undefined && value !== null) out[f.key] = value;
  };
  const split = find(KEYS.first) && find(KEYS.last);
  set(KEYS.first, d.firstName);
  set(KEYS.last, d.lastName);
  if (!split) set(KEYS.name, `${d.firstName} ${d.lastName}`);
  set(KEYS.email, d.email);
  set(KEYS.phone, d.phone);
  set(KEYS.company, d.company);
  set(KEYS.visiting, hostName);
  set(KEYS.news, d.news);
  const expiry = find(KEYS.expiry);
  if (expiry) {
    const end = await visitEnd(ctx, actor);
    const zone = await readOrgTimeZone(ctx.env.DB, actor.orgId);
    out[expiry.key] =
      expiry.format === 'date' ? localDate(end - 1, zone) : new Date(end).toISOString();
  }
  return out;
}
