import { CUSTOMER_VERDICT_COPY } from '@/shared/copy/scan-customer.ts';

/** What a verdict key resolves to while nothing sets it, per style (05-verdict-styles §3). */
export function verdictDefault(style: string, key: string): string | boolean | undefined {
  switch (key) {
    case 'style':
      return 'v1';
    case 'layout':
      return style === 'v3' ? 'arrow-hero' : style === 'v9' ? 'text' : 'stack';
    case 'fill':
      return style === 'v7' ? 'sheet' : 'wash';
    case 'glyphSize':
      return style === 'v8' ? 'hero' : 'normal';
    case 'arrows':
      return 'shaft';
    case 'routeStyle':
      return 'arrow';
    case 'caps':
      return style === 'v2';
    default:
      return undefined;
  }
}

/** The word a slot says while no level sets it. */
export function defaultWord(style: string, slot: string): string {
  const copy = (CUSTOMER_VERDICT_COPY as Record<string, Record<string, string>>)[style];
  if (slot === 'value') return 'Paid';
  return copy?.[slot] ?? '';
}
