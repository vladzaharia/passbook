/** Built-in connector types as people read them. Each connector definition's `displayName` is its entry here. */
export const CONNECTOR_NAME = {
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
  zapier: 'Zapier',
} as const satisfies Readonly<Record<string, string>>;

/** A connector type's name, or undefined for a type this build does not know. */
export const connectorName = (type: string): string | undefined =>
  Object.hasOwn(CONNECTOR_NAME, type)
    ? (CONNECTOR_NAME as Readonly<Record<string, string>>)[type]
    : undefined;
