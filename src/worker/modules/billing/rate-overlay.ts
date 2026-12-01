import type { Overlay } from '../../../shared/catalog/types.ts';
import { activeOverlay } from './repo-overlay.ts';
import { overlayOf } from './service-overlay.ts';

/**
 * The rater's plan terms for an org's subscription: on Enterprise the accepted overlay and its interval (the rater
 * refuses a quoted plan without one), otherwise nothing. Every `rateMonth` input for an org spreads this.
 */
export async function overlayRateInput(
  db: D1Database,
  orgId: string,
  sub: { plan_id: string; interval: 'month' | 'year' },
): Promise<{ overlay: Overlay; interval: 'month' | 'year' } | Record<string, never>> {
  if (sub.plan_id !== 'enterprise') return {};
  const row = await activeOverlay(db, orgId);
  return row ? { overlay: overlayOf(row), interval: row.interval } : {};
}
