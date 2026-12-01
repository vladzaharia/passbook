import { describe, expect, it } from 'vitest';
import { connectorDefinitions } from '@/generated/connectors.ts';
import { CONNECTOR_LABEL, span, valueText } from './item.ts';

describe('valueText', () => {
  it('reads day-count limits as spans', () => {
    expect(valueText('scans.retentionDays', 183)).toBe('6 months');
    expect(valueText('audit.retentionDays', 365)).toBe('1 year');
    expect(valueText('audit.retentionDays', 730)).toBe('2 years');
    expect(valueText('scans.retentionDays', 30)).toBe('1 month');
    expect(valueText('scans.retentionDays', 7)).toBe('7 days');
  });
  it('keeps No limit, Off and plain counts', () => {
    expect(valueText('scans.retentionDays', null)).toBe('No limit');
    expect(valueText('scans.retentionDays', 0)).toBe('Off');
    expect(valueText('api.keys', 5)).toBe('5');
    expect(span(1)).toBe('1 day');
  });
});

describe('span', () => {
  it.each([
    [30, '1 month'],
    [31, '31 days'],
    [45, '45 days'],
    [60, '2 months'],
    [183, '6 months'],
    [365, '1 year'],
    [400, '400 days'],
    [730, '2 years'],
  ])('%i days reads %s', (days, text) => {
    expect(span(days)).toBe(text);
  });
});

describe('connector labels', () => {
  it('shows labels, falls back to the id, keeps All and None', () => {
    expect(valueText('connectors', ['csv-url', 'file-upload', 'demo'])).toBe(
      'CSV sheet link, File upload, Demo',
    );
    expect(valueText('connectors', ['mystery'])).toBe('mystery');
    expect(valueText('connectors', ['*'])).toBe('Any');
    expect(valueText('connectors', [])).toBe('None');
  });
  it('matches the connector definitions', () => {
    expect(CONNECTOR_LABEL).toEqual(
      Object.fromEntries(connectorDefinitions.map((c) => [c.type, c.displayName])),
    );
  });
});
