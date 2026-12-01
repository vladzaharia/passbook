import { describe, expect, it } from 'vitest';
import { connectorDefinitions } from '@/generated/connectors.ts';
import { CONNECTOR_LABEL, formatCell } from './cell-format.ts';

describe('formatCell', () => {
  it('names connector entries instead of printing ids', () => {
    expect(formatCell('connectors', ['csv-url', 'file-upload'])).toBe(
      'CSV sheet link, File upload',
    );
    expect(formatCell('connectors', ['shopify/*'])).toBe('Shopify, all');
    expect(formatCell('connectors', ['*'])).toBe('Any');
    expect(formatCell('connectors', [])).toBe('None');
  });

  it('leaves other features to the shared formatter', () => {
    expect(formatCell('templates', null)).toBe('No limit');
    expect(formatCell('templates', undefined)).toBe('Off');
  });

  it('keeps the labels equal to the built-in connectors', () => {
    expect(Object.fromEntries(connectorDefinitions.map((c) => [c.type, c.displayName]))).toEqual(
      CONNECTOR_LABEL,
    );
  });
});
