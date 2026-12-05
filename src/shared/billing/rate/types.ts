import type {
  BilledMeterId,
  Catalog,
  EventPassSizeId,
  Overlay,
  PlanId,
} from '../../catalog/types.ts';

/** The month's figures: live passes is the busiest local day; event-pass meters are left out (C11). */
export type RateUsage = Readonly<Record<BilledMeterId, number>>;

export interface HeldAddonLine {
  id: string;
  quantity: number;
  /** Local day (0-based) it was bought this period; absent when held from the period start. */
  fromDay?: number;
  /** The plan it was bought on, when a change this period put the org there; absent means the starting plan. */
  plan?: PlanId;
}

export type PlanChange =
  /** A chosen upgrade on local day `day` (0-based), D3. */
  | { kind: 'upgrade'; to: PlanId; day: number }
  /** An AutoUp move: on `to` from the period start (12-autoup.md rule 2a). */
  | { kind: 'auto_up'; to: PlanId };

export interface EventPassBuy {
  size: EventPassSizeId;
  /** Attendees counted for the event. */
  attendees: number;
}

export interface Credit {
  id: string;
  amountMinor: number;
  createdAt: number;
  expiresAt: number | null;
}

export interface AnnualTerm {
  /** The term starts this period, so the plan's annual price is billed now. */
  starts: boolean;
  /** Local days in the term. */
  days: number;
  /** Local days from this period's start to term end. */
  daysLeft: number;
  /** The plan the term was paid for, when AutoUp has moved it since (follow-on `auto_up` lines). */
  paidPlan?: PlanId;
  /**
   * The org leaves annual billing at this period's end (a platform set to monthly): the local days of the term still
   * unused then. The period's moves are prorated to its end only and the unused days are credited (S1 R10).
   */
  leaves?: number;
}

export interface RateInput {
  catalog: Catalog;
  /** The subscription's plan at the period start. */
  plan: PlanId;
  interval: 'month' | 'year';
  /** Local days in the period. */
  days: number;
  usage: RateUsage;
  /** Add-ons held on `plan`, billed in advance at its prices. */
  addons?: readonly HeldAddonLine[];
  /** Plan changes in this period, in order. */
  changes?: readonly PlanChange[];
  /** The discount class (monthly only). */
  discount?: boolean;
  overlay?: Overlay;
  /** Custom overage cap; absent means the catalog default. */
  capMinor?: number;
  eventPasses?: readonly EventPassBuy[];
  credits?: readonly Credit[];
  /** When the statement is rated; needed when a credit can expire. */
  at?: number;
  /** Required for annual billing. */
  term?: AnnualTerm;
}

export type RateLineKind =
  | 'plan'
  | 'addon'
  | 'extra'
  | 'proration'
  | 'auto_up'
  | 'addon_included'
  | 'addon_mapped'
  | 'over_cap'
  | 'event_pass'
  | 'event_pass_extra'
  | 'credit'
  /** A statement below zero: the excess, carried to the next statement as a credit. */
  | 'credit_carry';

export interface RateLine {
  kind: RateLineKind;
  amountMinor: number;
  /** D2: plan and add-on fees in advance; the rest in arrears. */
  timing: 'advance' | 'arrears';
  plan?: PlanId;
  to?: PlanId;
  addonId?: string;
  meter?: BilledMeterId;
  quantity?: number;
  creditId?: string;
  size?: EventPassSizeId;
}

export interface MeterRating {
  meter: BilledMeterId;
  used: number;
  /** Null when the meter is agreed or reviewed rather than billed. */
  included: number | null;
  blocks: number;
  extraMinor: number;
  /** Past a hard limit (Stub); never billed. */
  overHard: boolean;
}

export interface RateCandidate {
  /** The plan the path ends on. */
  plan: PlanId;
  /** Starting plan first. */
  path: PlanId[];
  totalMinor: number;
  chosen: boolean;
}

export interface RateEvidence {
  /** The subscription's plan at the period end. */
  plan: PlanId;
  /** The plan whose allowances rate the month; a rule 2a recount is the candidate marked `chosen`. */
  billedOn: PlanId;
  interval: 'month' | 'year';
  discountPct: number;
  meters: MeterRating[];
  /** Extras on `billedOn`, before the cap. */
  extrasMinor: number;
  capMinor: number | null;
  /** Rule 2a: each plan the period was on, rated unclamped with its own add-ons. */
  candidates?: RateCandidate[];
  creditsLeft: { id: string; amountMinor: number }[];
  /** What a statement below zero carries forward as a new credit. */
  carryMinor?: number;
  /** Add-ons held that the overlay neither includes nor prices; not billed. */
  unpriced?: string[];
}

export interface RateResult {
  lines: RateLine[];
  total: number;
  evidence: RateEvidence;
}
