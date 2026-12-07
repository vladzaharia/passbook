import type { z } from 'zod';
import type {
  RouteSchema,
  ScanCustomerViewReadSchema,
} from '../../../shared/contracts/scan-customer.ts';
import { formatTime } from '../../lib/format.ts';
import type { MarqueeExtras, Route } from './content.ts';

type CustomerView = z.output<typeof ScanCustomerViewReadSchema>;

const ROUTE: Record<z.infer<typeof RouteSchema>, Route> = {
  left: 'l',
  'ahead-left': 'l',
  right: 'r',
  'ahead-right': 'r',
  ahead: 'a',
  up: 'a',
  down: 'a',
  back: 'a',
};

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The validity line. The server sends it ready ("Good until 1:07 PM", already in the org zone) and
 * it shows as it came; a bare ISO time is formatted in the org zone, never the screen's own.
 */
export function untilText(until: string, timeZone: string): string {
  if (!DATE_TIME.test(until)) return until;
  return `Good until ${formatTime(Date.parse(until), timeZone)}`;
}

/**
 * The verdict word. A value view's band headline is the receipt label ("Paid"), so the title stays
 * unset and the verdict word ("Checked in") comes from the screen's own words.
 */
export function viewTitle(view: CustomerView | null | undefined): string | undefined {
  if (!view) return undefined;
  return view.screen === 'ok' && !view.partial && view.figure ? undefined : view.band.headline;
}

/**
 * What a level-2 body adds to the layer: the Already-in hold, the amber partial, the receipt value,
 * the lane arrow, validity and stamps. A level-1 body carries none of them, so this is `{}`. A hold
 * has no person, time or count: nothing but the hold flag comes from it.
 */
export function viewExtras(view: CustomerView | null | undefined, timeZone: string): MarqueeExtras {
  if (!view) return {};
  if (view.screen === 'hold') return { hold: true };
  if (view.screen !== 'ok') return {};
  const out: MarqueeExtras = {};
  // An amber partial says its own line; a figure beside it would turn it back into a receipt.
  if (view.partial) out.partial = true;
  else if (view.figure) {
    out.receipt = {
      label: view.band.headline,
      value: view.figure,
      note: view.band.sub ?? undefined,
    };
  }
  // The arrow points the way in; a check-out is the door, so it takes none.
  if (view.route && view.direction !== 'out') out.route = ROUTE[view.route];
  if (view.lane) out.lane = view.lane;
  if (view.until) out.until = untilText(view.until, timeZone);
  if (view.progress) out.progress = view.progress;
  return out;
}
