import { describe, expect, it } from 'vitest';
import { span, valueText } from './item.ts';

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
