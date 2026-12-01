import type { Overlay, PlanId } from '../../../catalog/types.ts';
import type { HeldAddonLine, RateUsage } from '../types.ts';
import { SIM_OFF_ROWS } from './sim-off.ts';

/*
 * Where the simulator's pack inference differs from the catalog:
 * - events-festival peak, retail-coupon-campaign peak: the simulator buys "Event scanners 25" ($25), which the
 *   catalog removed (the event pass replaced it). The fixture holds 5-scanner packs for the same deficit instead
 *   (70 scanners: 14 × $25; 10 scanners: 2 × $25), so the expected totals are $1,109 and $1,530.50.
 * - events-festival peak and ramp:0, events-ferry peak: the simulator found no webhooks or zones pack on Admit One,
 *   and the catalog sells both. The fixture keeps the simulator's packs, so the totals match.
 * - dev-solo-booking peak: over Stub's hard limits; nothing past them is billed, $0 in both.
 * - The eight Enterprise archetypes: the simulator prices Enterprise at $2,500 with live passes past 75,000 at $1
 *   and passes issued past 300,000 at $0.20 per 100, emails agreed. They are rated through SIM_OVERLAY, which
 *   carries those terms (the catalog's Enterprise is quoted).
 * - The simulator rounds the whole month once; the rater rounds each line. Every price in these months is whole
 *   cents after the discount class, so the totals agree to the cent.
 * - Plan ids: the simulator's `free` is the catalog's `trial` (Stub).
 * Rows carry a raised custom cap: the simulator does not clamp.
 */

export interface SimMonth {
  id: string;
  month: string;
  plan: PlanId;
  discount: boolean;
  usage: RateUsage;
  addons: HeldAddonLine[];
  simMinor: number;
  expectMinor: number;
}

const int = (s: string | undefined): number => {
  const n = Number(s);
  if (!Number.isSafeInteger(n)) throw new Error(`fixture number ${s}`);
  return n;
};

export const SIM_MONTHS: SimMonth[] = SIM_OFF_ROWS.trim()
  .split('\n')
  .map((row) => {
    const [id = '', month = '', plan, disc, live, issued, emails, addons = '-', sim, expect] =
      row.split(' ');
    const simMinor = int(sim);
    return {
      id,
      month,
      plan: plan as PlanId,
      discount: disc === '1',
      usage: { live_passes: int(live), passes_issued: int(issued), emails: int(emails) },
      addons:
        addons === '-'
          ? []
          : addons.split(',').map((a) => {
              const [aid = '', q] = a.split(':');
              return { id: aid, quantity: int(q) };
            }),
      simMinor,
      expectMinor: expect === '-' ? simMinor : int(expect),
    };
  });

/** The simulator's Enterprise terms as an overlay. */
export const SIM_OVERLAY: Overlay = {
  id: 'sim-enterprise',
  orgId: 'sim',
  catalogVersion: 1,
  basePlan: 'enterprise',
  interval: 'month',
  priceMinor: 250_000,
  termMonths: 12,
  netDays: 30,
  meters: {
    live_passes: { kind: 'blocks', included: 75_000, blockSize: 100, blockMinor: 100 },
    passes_issued: { kind: 'blocks', included: 300_000, blockSize: 100, blockMinor: 20 },
    emails: { kind: 'agreed' },
    pass_updates: { kind: 'agreed' },
    scans: { kind: 'agreed' },
    api_calls: { kind: 'agreed' },
    webhook_deliveries: { kind: 'agreed' },
  },
  includedAddons: [],
  values: {},
  contract: { uptimePct: null, credits: [], namedContact: false },
  acceptedAt: null,
};
