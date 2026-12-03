import { describe, expect, it } from 'vitest';
import { optionChanges } from './option-changes.ts';

describe('optionChanges', () => {
  it('lists only the options that move', () => {
    expect(optionChanges('nfc', 'basic', 'secure')).toEqual([
      { label: 'Secure NFC tags', from: 'Off', to: 'On' },
    ]);
  });
  it('reads limited connectors with their recipes', () => {
    const rows = optionChanges('connectors', ['csv-url'], ['csv-url', 'shopify/orders']);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.to).toBe('Limited: orders');
  });
  it('is empty for other features and for no change', () => {
    expect(optionChanges('print', 0, 1)).toEqual([]);
    expect(optionChanges('nfc', 'basic', 'basic')).toEqual([]);
  });
});
