import { describe, expect, it } from 'vitest';
import { formatCell } from './cell-format.ts';

describe('formatCell', () => {
  it('names connector entries instead of printing ids', () => {
    expect(formatCell('connectors', ['csv-url', 'file-upload'])).toBe(
      'CSV sheet link, File upload',
    );
    expect(formatCell('connectors', ['shopify/*'])).toBe('Shopify, all');
    expect(formatCell('connectors', ['*'])).toBe('All connectors');
    expect(formatCell('connectors', [])).toBe('None');
    expect(formatCell('connectors', ['constructor'])).toBe('Constructor');
  });

  it('leaves other features to the shared formatter', () => {
    expect(formatCell('templates', null)).toBe('No limit');
    expect(formatCell('templates', undefined)).toBe('Off');
  });
});
