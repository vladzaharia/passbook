import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { formatValue } from '@/web/admin/orgs/features/values.ts';

/** Built-in connector types as the Connections picker names them (a test holds these to the registry). */
export const CONNECTOR_LABEL: Readonly<Record<string, string>> = {
  calcom: 'Cal.com',
  'csv-url': 'CSV sheet link',
  demo: 'Demo',
  'file-upload': 'File upload',
  'http-json': 'REST API',
  shopify: 'Shopify',
  stripe: 'Stripe',
  tickettailor: 'Ticket Tailor',
  'webhook-push': 'Webhook push',
  woocommerce: 'WooCommerce',
};

const words = (id: string): string =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]+/g, ' ');

/** One `connectors` entry: a type, `*`, or `type/*` for every recipe of a type. */
function entryLabel(entry: string): string {
  const [type = entry, rest] = entry.split('/');
  const name = CONNECTOR_LABEL[type] ?? words(type);
  return rest === undefined ? name : rest === '*' ? `${name}, all` : `${name}, ${rest}`;
}

/** A value as the matrix shows it: `formatValue`, with connector entries named instead of raw ids. */
export function formatCell(key: EntitlementKey, value: EntitlementValue | undefined): string {
  if (key !== 'connectors' || !Array.isArray(value) || value.length === 0 || value.includes('*'))
    return formatValue(key, value);
  return value.map(entryLabel).join(', ');
}
