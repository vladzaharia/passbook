import { rateMeters } from '@/shared/billing/rate/meters.ts';
import { formatMinor } from '@/shared/catalog/format.ts';
import {
  BILLED_METERS,
  type BilledMeterId,
  type MeterId,
  type MeterTerms,
} from '@/shared/catalog/types.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import type { Usage } from '@/shared/contracts/usage.ts';
import { PLAN_SLEEVE_COPY as COPY, type SleeveStampKey } from '@/shared/copy/plan-sleeve.ts';
import { meterState } from './meter-state.ts';
import type { TicketPrice } from './ticket.tsx';

export interface TicketRow {
  id: BilledMeterId;
  label: string;
  value: number;
  /** Null is no limit. */
  limit: number | null;
  /** Nothing past the limit (Stub). */
  hard: boolean;
  blocks: number;
  extraMinor: number;
  /** "$6.00 so far"; undefined on a hard row. */
  extra?: string;
}

export interface PlanTicketModel {
  plan: string;
  title: string;
  price: TicketPrice | null;
  /** The subscription's start day, `YYYY-MM-DD` in the org zone. */
  since: string | null;
  stamp?: SleeveStampKey;
  rows: TicketRow[];
  /** Billed rows wait for usage. */
  pending: boolean;
}

const LABEL: Record<BilledMeterId, string> = {
  live_passes: COPY.row.livePasses,
  passes_issued: COPY.row.passesIssued,
  emails: COPY.row.emails,
};

const usedOf = (usage: Usage, meter: string): number =>
  usage.meters.find((m) => m.meter === meter)?.value ?? 0;

/** Rows from the subscription's own terms and the period's usage. */
function billedRows(terms: Record<string, MeterTerms>, usage: Usage): TicketRow[] {
  const all = Object.fromEntries(
    [
      'live_passes',
      'passes_issued',
      'emails',
      'pass_updates',
      'scans',
      'api_calls',
      'webhook_deliveries',
    ].map((m) => [m, terms[m] ?? { kind: 'agreed' }]),
  ) as Record<MeterId, MeterTerms>;
  const rated = rateMeters(all, {
    live_passes: usedOf(usage, 'live_passes'),
    passes_issued: usedOf(usage, 'passes_issued'),
    emails: usedOf(usage, 'emails'),
  });
  return rated.flatMap((r) => {
    const t = all[r.meter];
    if (r.included === null || (t.kind !== 'blocks' && t.kind !== 'hard')) return [];
    const extra =
      t.kind === 'blocks'
        ? `${formatMinor(r.extraMinor, { cents: r.extraMinor > 0 })} ${COPY.soFar}`
        : undefined;
    return [
      {
        id: r.meter,
        label: LABEL[r.meter],
        value: r.used,
        limit: r.included,
        hard: t.kind === 'hard',
        blocks: r.blocks,
        extraMinor: r.extraMinor,
        ...(extra ? { extra } : {}),
      },
    ];
  });
}

/** The caps and counts the plan read itself reports, per billed meter. */
function planSources(
  plan: OrgPlanDto,
): { id: BilledMeterId; limit: number | null; used: number | null }[] {
  const live = plan.limits.find((l) => l.key === 'passes.live');
  return [
    { id: 'live_passes', limit: live?.limit ?? null, used: live?.used ?? null },
    ...BILLED_METERS.filter((m) => m !== 'live_passes').map((id) => {
      const m = plan.meters.find((x) => x.meter === id);
      return { id, limit: m?.limit ?? null, used: m?.used ?? null };
    }),
  ];
}

/** An unbilled plan (Unlimited): the use, against the caps the plan read reports (none: no limit). */
const openRows = (plan: OrgPlanDto, usage: Usage): TicketRow[] =>
  planSources(plan).map((s) => ({
    id: s.id,
    label: LABEL[s.id],
    value: usedOf(usage, s.id),
    limit: s.limit,
    hard: false,
    blocks: 0,
    extraMinor: 0,
  }));

/** Without usable subscription terms: what the plan read itself reports. Limits only, so hard. */
function planRows(plan: OrgPlanDto, usage: Usage | null | undefined): TicketRow[] {
  return planSources(plan).flatMap((s) =>
    s.limit === null || s.used === null
      ? []
      : [
          {
            id: s.id,
            label: LABEL[s.id],
            value: usage ? usedOf(usage, s.id) : s.used,
            limit: s.limit,
            hard: true,
            blocks: 0,
            extraMinor: 0,
          },
        ],
  );
}

/**
 * The plan ticket as data, for both plan pages. `usage` undefined is loading; null is unavailable.
 * The price shows only while the subscription is the plan the org is on.
 */
export function planTicketModel(
  plan: OrgPlanDto,
  usage: Usage | null | undefined,
): PlanTicketModel {
  const sub = plan.subscription;
  const terms = sub?.meters ?? null;
  const drift = sub !== null && sub.planId !== plan.preset;
  const pending = sub !== null && !drift && usage === undefined;
  const rows =
    !sub || drift
      ? planRows(plan, usage)
      : usage
        ? terms
          ? billedRows(terms as Record<string, MeterTerms>, usage)
          : openRows(plan, usage)
        : [];
  const priced = sub !== null && !drift && sub.priceMinor !== null;
  const full = rows.some((r) => r.hard && meterState(r.value, r.limit) === 'full');
  return {
    plan: plan.preset ?? '',
    title: plan.label ?? '',
    price:
      priced && sub?.priceMinor != null
        ? { amount: formatMinor(sub.priceMinor), per: COPY.per[sub.interval] }
        : null,
    since: sub?.startsOn ?? null,
    ...(full ? { stamp: 'atLimit' as const } : {}),
    rows,
    pending,
  };
}
