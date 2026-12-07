import type { BrandId } from '../generated/brand-marks/types.ts';

/**
 * Pricing-row icon keys that are a feature brand: the row shows that brand's ticket icon instead of a row
 * glyph. Read by tools/build-plan-icons.ts (the one place ROW_ICONS is composed), so every surface that
 * draws a row icon (RowIcon, the marketing page, SSR, email) follows. Greenlight is staff-only: never here.
 */
export const ROW_BRAND: Readonly<Record<string, BrandId>> = {
  'live-code': 'livecode',
  'live-code-door': 'livecode',
  'copy-proof-nfc-tags': 'truetag',
  'paper-tickets-and-print-sheets': 'passprint',
  'customer-facing-screen': 'marquee',
  'self-check-in-kiosk': 'lobby',
  'kiosk-walk-ins-and-waivers': 'lobby',
  'ask-buddy': 'askbuddy',
};

/** Mapped keys with no glyph row of their own: key to the area its ticket sorts under. */
export const BRAND_ONLY_ROWS: Readonly<Record<string, string>> = { 'ask-buddy': 'templates' };
