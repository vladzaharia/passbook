import { describe, expect, it } from 'vitest';
import {
  expandOptions,
  type InclusionItem,
  isLineChanged,
  labelOf,
  span,
  valueText,
} from './item.ts';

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
  it('shows labels in display order, never a raw id, keeps All and None', () => {
    expect(valueText('connectors', ['csv-url', 'file-upload', 'demo'])).toBe(
      'CSV sheet link, Demo, File upload',
    );
    expect(valueText('connectors', ['mystery'])).toBe('Mystery');
    expect(valueText('connectors', ['*'])).toBe('All connectors');
    expect(valueText('connectors', [])).toBe('None');
  });
});

describe('split features on the inclusions list', () => {
  const connectors = (value: string[], planValue: string[]): InclusionItem => ({
    key: 'connectors',
    value,
    source: 'override',
    planValue,
  });
  it('marks only the lines whose state differs from the plan', () => {
    const lines = expandOptions([
      { key: 'scanning.rules', value: 'inout', source: 'override', planValue: 'basic' },
    ]);
    expect(lines.filter(isLineChanged).map((l) => l.option?.line.label)).toEqual(['Check-out']);
  });
  it('marks the first line when the override moves no line', () => {
    const lines = expandOptions([connectors(['demo', 'x'], ['demo', 'x/*'])]);
    expect(lines.filter(isLineChanged)).toHaveLength(1);
  });
  it('heads the block list Pass styles', () => {
    expect(labelOf('templates.stylesBlocked')).toBe('Pass styles');
    expect(labelOf('connectors')).toBe('Connectors');
  });
});
