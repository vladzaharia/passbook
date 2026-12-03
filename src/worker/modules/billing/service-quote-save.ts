import type { QuoteFigures, QuoteInput } from '../../../shared/contracts/quotes.ts';
import type {
  CreateQuoteInput,
  PatchQuoteInput,
  QuoteDto,
} from '../../../shared/contracts/quotes-saved.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { addDays, localDate, startOfDay } from '../../../shared/zoned.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { requireNotPersonal } from '../orgs/personal-guard.ts';
import { orgIsActive } from '../orgs/repo.ts';
import { orgIsDeveloper } from '../orgs/repo-entitlements.ts';
import { getOrgSettings } from '../settings/service.ts';
import {
  effectiveStatus,
  insertQuote,
  orgExists,
  type QuoteFields,
  updateDraft,
} from './repo-quotes.ts';
import { loadQuote, readQuote } from './service-quote-view.ts';
import { figuresFor } from './service-quotes.ts';

const EXPIRY_DAYS = { default: 30, max: 180 };

/** The org must exist, be active, be neither personal nor a developer org; a prospect has nothing to check. */
export async function checkCustomer(ctx: ServiceContext, orgId: string | null): Promise<void> {
  if (orgId === null) return;
  const db = ctx.env.DB;
  if (!(await orgExists(db, orgId)))
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  if (!(await orgIsActive(db, orgId)))
    throw new ForbiddenError('This organization is not active.', 'ORG_INACTIVE');
  await requireNotPersonal(db, orgId);
  if (await orgIsDeveloper(db, orgId))
    throw new ValidationError(
      'That plan does not fit this organization type. Choose another plan.',
      [{ path: 'input.customer.orgId', message: 'Not available for this organization.' }],
      'PLAN_ORG_KIND_MISMATCH',
    );
}

/** A margin under the minimum is refused; below the floor needs a note (step-up or the money scope is the route's). */
export function checkGuardrails(figures: QuoteFigures, note: string | null): void {
  if (figures.flags.marginTooLow)
    throw new ValidationError(
      'The margin is under the minimum in the pricing guide. Raise the price.',
      [{ path: 'input.quotedMinor', message: 'Margin too low.' }],
      'QUOTE_MARGIN_TOO_LOW',
    );
  if (figures.flags.belowFloor && !note)
    throw new ValidationError(
      'This price is below the plan floor. Add a note to save it.',
      [{ path: 'note', message: 'Required below the plan floor.' }],
      'QUOTE_BELOW_FLOOR',
    );
}

/** The org's zone; a prospect's is the platform default. Never UTC. */
const zoneOf = async (ctx: ServiceContext, orgId: string | null) =>
  resolveOrgTimeZone(orgId ? (await getOrgSettings(ctx, orgId))['org.timeZone'] : undefined);

/** Today in the zone through 180 days on; a valid-until day is a date, and the quote runs through its end. */
function expiryOf(ctx: ServiceContext, zone: string, on: string | undefined, explicit: boolean) {
  const today = localDate(ctx.clock.now(), zone);
  const expiresOn = on ?? addDays(today, EXPIRY_DAYS.default);
  if (explicit && (expiresOn < today || expiresOn > addDays(today, EXPIRY_DAYS.max)))
    throw new ValidationError(
      'Pick a valid-until date within 180 days.',
      [{ path: 'expiresOn', message: 'Outside the next 180 days.' }],
      'QUOTE_EXPIRY_INVALID',
    );
  return { expiresOn, expiresAt: startOfDay(addDays(expiresOn, 1), zone) };
}

async function fieldsOf(
  ctx: ServiceContext,
  input: QuoteInput,
  note: string | null,
  expiry: { zone: string; on: string | undefined; explicit: boolean },
): Promise<{ fields: QuoteFields; figures: QuoteFigures }> {
  await checkCustomer(ctx, input.customer.orgId);
  const { figures, catalogVersion } = await figuresFor(ctx, input);
  checkGuardrails(figures, note);
  const e = expiryOf(ctx, expiry.zone, expiry.on, expiry.explicit);
  return {
    figures,
    fields: {
      orgId: input.customer.orgId,
      prospect: input.customer.prospect,
      inputJson: JSON.stringify(input),
      figuresJson: JSON.stringify(figures),
      quotedMinor: figures.quotedMinor,
      suggestedMinor: figures.suggestedMinor,
      catalogVersion,
      note,
      zone: expiry.zone,
      ...e,
    },
  };
}

/** A platform audit row: the customer org is named in the detail, never in `orgId`, so its own log shows no quote before accept. */
const auditOf = (
  actor: Actor,
  orgId: string | null,
  id: string,
  action: string,
  detail: Record<string, unknown>,
) => ({
  ...auditActor(actor),
  orgId: null,
  ...(orgId ? { detail: { org: orgId, ...detail } } : { detail }),
  action,
  targetType: 'billing_quote',
  targetId: id,
});

/** A platform admin saves a draft. The server works out every figure; a client never sends one. */
export async function saveQuote(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  body: CreateQuoteInput,
): Promise<QuoteDto> {
  const orgId = body.input.customer.orgId;
  const note = body.note ?? null;
  const zone = await zoneOf(ctx, orgId);
  const { fields, figures } = await fieldsOf(ctx, body.input, note, {
    zone,
    on: body.expiresOn,
    explicit: body.expiresOn !== undefined,
  });
  const id = ctx.ids.id();
  await insertQuote(
    ctx,
    { id, fields, admin, by: await byUserOfCaller(ctx.env.DB, admin), now: ctx.clock.now() },
    auditOf(actor, orgId, id, 'billing.quote_save', {
      quotedMinor: fields.quotedMinor,
      suggestedMinor: fields.suggestedMinor,
      catalogVersion: fields.catalogVersion,
      ...(figures.flags.belowFloor ? { belowFloor: true } : {}),
    }),
  );
  ctx.log.info('billing.quote_saved', { quoteId: id, ...(orgId ? { orgId } : {}) });
  return readQuote(ctx, id);
}

/** A draft changes; every change recomputes the figures. */
export async function patchQuote(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  id: string,
  body: PatchQuoteInput,
): Promise<QuoteDto> {
  const row = await loadQuote(ctx, id);
  if (effectiveStatus(row, ctx.clock.now()) === 'expired')
    throw new ConflictError('This quote has expired. Save a new quote.', 'QUOTE_EXPIRED');
  if (row.status !== 'draft')
    throw new ConflictError('Only a draft can change. Save a new quote.', 'QUOTE_NOT_DRAFT');
  if (row.revision !== body.revision)
    throw new ConflictError('The quote changed. Reload and retry.', 'QUOTE_CHANGED');
  const input = body.input ?? (JSON.parse(row.input_json) as QuoteInput);
  const orgId = input.customer.orgId;
  const note = body.note === undefined ? row.note : body.note;
  const zone = orgId === row.org_id ? row.zone : await zoneOf(ctx, orgId);
  const { fields, figures } = await fieldsOf(ctx, input, note, {
    zone,
    on: body.expiresOn ?? row.expires_on,
    explicit: body.expiresOn !== undefined || zone !== row.zone,
  });
  await updateDraft(
    ctx,
    {
      id,
      revision: row.revision,
      fields,
      admin,
      by: await byUserOfCaller(ctx.env.DB, admin),
      now: ctx.clock.now(),
    },
    auditOf(actor, orgId, id, 'billing.quote_update', {
      quotedMinor: fields.quotedMinor,
      revision: row.revision + 1,
      ...(figures.flags.belowFloor ? { belowFloor: true } : {}),
    }),
  );
  ctx.log.info('billing.quote_saved', { quoteId: id, ...(orgId ? { orgId } : {}) });
  return readQuote(ctx, id);
}
