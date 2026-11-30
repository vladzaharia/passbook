import { describe, expect, it } from 'vitest';
import { zoneAbbr } from './layout-zone.ts';

describe('zoneAbbr', () => {
  it('names the zones in the table, standard and daylight', () => {
    expect(zoneAbbr('America/Los_Angeles', '2026-01-15T12:00:00Z')).toBe('PST');
    expect(zoneAbbr('America/Los_Angeles', '2026-07-15T12:00:00Z')).toBe('PDT');
    expect(zoneAbbr('Europe/London', '2026-07-15T12:00:00Z')).toBe('BST');
    expect(zoneAbbr('UTC', '2026-07-15T12:00:00Z')).toBe('UTC');
  });

  it('writes any other zone as GMT and its offset, never an ICU name', () => {
    expect(zoneAbbr('Pacific/Auckland', '2026-01-15T00:00:00Z')).toBe('GMT+13');
    expect(zoneAbbr('Asia/Kolkata', '2026-01-15T00:00:00Z')).toBe('GMT+5:30');
    expect(zoneAbbr('America/St_Johns', '2026-01-15T12:00:00Z')).toBe('GMT-3:30');
    expect(zoneAbbr('Europe/Paris', '2026-07-15T12:00:00Z')).toBe('GMT+2');
    expect(zoneAbbr('Africa/Abidjan', '2026-07-15T12:00:00Z')).toBe('GMT');
  });

  it('gives nothing for an unknown zone or time', () => {
    expect(zoneAbbr('Nowhere/Land', '2026-07-15T12:00:00Z')).toBeUndefined();
    expect(zoneAbbr('UTC', 'not a time')).toBeUndefined();
  });
});
