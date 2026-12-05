import type { PassStyle } from '@/passkit/types.ts';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from './entitlements/labels.ts';

/** Level options by feature key and level name. */
export const LEVEL_OPTION_LABEL: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  nfc: { basic: 'Basic NFC tags', secure: 'Secure NFC tags' },
  'scanning.rules': { basic: 'Check-in', inout: 'Check-out', capacity: 'Hard limits' },
  api: { read: 'API read', full: 'API write' },
};

/** Pass styles a plan can block, by style id. */
export const PASS_STYLE_LABEL: Readonly<Record<PassStyle, string>> = {
  boardingPass: 'Boarding passes',
  coupon: 'Coupons',
  eventTicket: 'Event tickets',
  generic: 'Generic passes',
  posterGeneric: 'Poster passes',
  storeCard: 'Store cards',
};

export const ALL_CONNECTORS_LABEL = 'All connectors';

/** Why an option cannot be changed. */
export const OPTION_LOCK_TEXT = {
  base: 'always on',
  all: 'included in All connectors',
} as const;

/** The heading of a split feature when its option lines follow; the block list reads by what it leaves allowed. */
export const OPTION_FEATURE_LABEL: Readonly<Partial<Record<EntitlementKey, string>>> = {
  nfc: ENTITLEMENT_LABEL.nfc,
  'scanning.rules': ENTITLEMENT_LABEL['scanning.rules'],
  api: ENTITLEMENT_LABEL.api,
  'templates.stylesBlocked': 'Pass styles',
  connectors: ENTITLEMENT_LABEL.connectors,
};

export const ALL_STYLES_TEXT = 'All';
export const NO_OPTIONS_TEXT = 'None';

/** Recipes a connector can be limited to, by `type/recipe`. */
export const RECIPE_NAME: Readonly<Record<string, string>> = {
  'webhook-push/custom': 'Custom sender',
  'webhook-push/shopify-orders': 'Shopify orders',
  'webhook-push/shopify-customers': 'Shopify customers',
  'webhook-push/stripe-subscriptions': 'Stripe subscriptions',
  'webhook-push/stripe-payments': 'Stripe payments',
  'webhook-push/calcom-bookings': 'Cal.com bookings',
  'webhook-push/woocommerce-orders': 'WooCommerce orders',
  'webhook-push/tickettailor-tickets': 'Ticket Tailor tickets',
  'shopify/webhook': 'Webhook',
  'stripe/webhook': 'Webhook',
  'woocommerce/webhook': 'Webhook',
  'calcom/webhook': 'Webhook',
  'tickettailor/webhook': 'Webhook',
};

/** A recipe as people read it; a recipe this build has no name for keeps its id. */
export const recipeName = (type: string, recipe: string): string =>
  Object.hasOwn(RECIPE_NAME, `${type}/${recipe}`)
    ? (RECIPE_NAME[`${type}/${recipe}`] ?? recipe)
    : recipe;
