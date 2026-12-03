import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import type { EventPassCreate, EventPassDto } from '../../../shared/contracts/billing-purchases.ts';
import { addDays, dayRange, localDate } from '../../../shared/zoned.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { eventAttendees, eventEmails } from '../usage/repo-event.ts';
import {
  type EventPassRow,
  eventPassBindings,
  eventPassByKey,
  eventPassRow,
  insertEventPass,
  orgTemplateIds,
  startEventPass,
} from './repo-purchase.ts';
import { loadPurchaseContext } from './service-addons.ts';
import { prepareOneOff } from './service-one-off.ts';

const gone = () => new NotFoundError('Event pass not found.', 'EVENT_PASS_NOT_FOUND');

async function toDto(
  ctx: ServiceContext,
  orgId: string,
  r: EventPassRow,
  zone: string,
): Promise<EventPassDto> {
  const [bindings, attendees, emails] = await Promise.all([
    eventPassBindings(ctx.env.DB, r.id),
    eventAttendees(ctx.env.DB, orgId, r.id),
    eventEmails(ctx.env.DB, orgId, r.id),
  ]);
  const doorDays = bindings.filter((b) => b.kind === 'door_day').map((b) => b.ref);
  const ended = r.status === 'ended' || ctx.clock.now() >= r.ends_at;
  return {
    id: r.id,
    orgId,
    size: r.size,
    status: ended ? 'ended' : r.status,
    timeZone: zone,
    onSaleFrom: localDate(r.on_sale_from, zone),
    templateIds: bindings.filter((b) => b.kind === 'template').map((b) => b.ref),
    // Door days are held until the pass ends, then released.
    doorDays: ended ? [] : doorDays,
    releasedDoorDays: ended ? doorDays : [],
    feeMinor: r.fee_minor,
    acceptedTotalMinor: r.accepted_total_minor,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    attendees,
    emails,
  };
}

/** Buys an event pass: one fee, charged once, with its templates and door days bound. Not sold on Stub. */
export async function createEventPass(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  body: EventPassCreate,
  key: string,
): Promise<EventPassDto> {
  const orgId = authority.orgId;
  const p = await loadPurchaseContext(ctx, orgId);
  const prior = await eventPassByKey(ctx.env.DB, orgId, key);
  if (prior) return toDto(ctx, orgId, prior, p.zone);
  const plan = p.sub.plan_id as PlanId;
  const terms = p.catalog.eventPass;
  if (!terms.plans.includes(plan))
    throw new ConflictError('Event passes are not sold on your plan.', 'EVENT_PASS_NOT_SOLD');
  const days = [...new Set(body.doorDays)].sort();
  if (days.length > terms.doorDays)
    throw new ValidationError(`Up to ${terms.doorDays} door days.`, [
      { path: 'doorDays', message: `At most ${terms.doorDays}.` },
    ]);
  const today = localDate(p.now, p.zone);
  const first = days[0] ?? today;
  if (first < today || body.onSaleFrom > first)
    throw new ValidationError('Sales start by the first door day, which is not past.', [
      { path: 'onSaleFrom', message: 'Must be on or before the first door day.' },
    ]);
  const templateIds = [...new Set(body.templateIds)];
  const owned = await orgTemplateIds(ctx.env.DB, orgId, templateIds);
  if (owned.length !== templateIds.length)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  const rated = rateMonth({ ...p.input, eventPasses: [{ size: body.size, attendees: 0 }] });
  const feeLine = rated.lines.find((l) => l.kind === 'event_pass');
  const fee = feeLine?.amountMinor ?? 0;
  if (body.acceptedTotalMinor !== undefined && body.acceptedTotalMinor !== fee)
    throw new ConflictError('The price changed. Review the new total.', 'PREVIEW_CHANGED');
  const last = days.at(-1) ?? first;
  const pass = {
    id: ctx.ids.id(),
    catalogVersion: p.sub.catalog_version,
    size: body.size,
    onSaleFrom: dayRange(body.onSaleFrom, p.zone)[0],
    endsAt: dayRange(addDays(last, 0), p.zone)[1],
    feeMinor: fee,
    acceptedTotalMinor: fee,
    createdBy: authority.kind === 'session' ? authority.userId : null,
    createdAt: p.now,
    idempotencyKey: key,
    templateIds,
    doorDays: days,
  };
  const oneOff = feeLine
    ? await prepareOneOff(ctx, {
        orgId,
        source: { kind: 'event_pass', id: pass.id },
        lines: [feeLine],
        acceptedTotalMinor: fee,
        input: { ...p.input, eventPasses: [{ size: body.size, attendees: 0 }] },
        span: [p.now, pass.endsAt],
        zone: p.zone,
        catalogVersion: p.sub.catalog_version,
      })
    : null;
  try {
    await insertEventPass(
      ctx,
      authority,
      pass,
      {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_event_pass',
        targetType: 'org',
        targetId: orgId,
        detail: { eventPass: pass.id, size: body.size, feeMinor: fee, doorDays: days.length },
      },
      oneOff,
    );
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') {
      const again = await eventPassByKey(ctx.env.DB, orgId, key);
      if (again) return toDto(ctx, orgId, again, p.zone);
    }
    throw error;
  }
  const row = await eventPassRow(ctx.env.DB, orgId, pass.id);
  if (!row) throw gone();
  return toDto(ctx, orgId, row, p.zone);
}

export async function readEventPass(
  ctx: ServiceContext,
  orgId: string,
  id: string,
): Promise<EventPassDto> {
  const [row, p] = await Promise.all([
    eventPassRow(ctx.env.DB, orgId, id),
    loadPurchaseContext(ctx, orgId),
  ]);
  if (!row) throw gone();
  return toDto(ctx, orgId, row, p.zone);
}

/** A platform admin starts a pending pass on terms, now. */
export async function startPass(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  orgId: string,
  id: string,
): Promise<EventPassDto> {
  const row = await eventPassRow(ctx.env.DB, orgId, id);
  if (!row) throw gone();
  if (row.status !== 'pending')
    throw new ConflictError('This event pass has started.', 'EVENT_PASS_STARTED');
  await startEventPass(ctx, admin, orgId, id, ctx.clock.now(), {
    ...auditActor(actor),
    orgId,
    action: 'org.billing_event_pass_start',
    targetType: 'org',
    targetId: orgId,
    detail: { eventPass: id },
  });
  return readEventPass(ctx, orgId, id);
}
