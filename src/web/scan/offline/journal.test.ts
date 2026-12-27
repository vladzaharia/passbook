import { describe, expect, it } from 'vitest';
import { activeMarker, type JournalChange } from './journal.ts';

describe('active journal allocation', () => {
  const leased = { namespace: 'unit:reader:visit', unitId: 'visit' } as JournalChange;
  it('refuses a lost or superseded unit while preserving the installed unit', () => {
    expect(activeMarker(leased)).toBe(false);
    expect(activeMarker(leased, { id: 'other' })).toBe(false);
    expect(activeMarker(leased, { id: 'visit' })).toBe(true);
    expect(activeMarker({ ...leased, unitId: undefined }, { id: 'visit' })).toBe(false);
    expect(activeMarker({ ...leased, unitId: 'other' }, { id: 'other' })).toBe(false);
  });
  it('never substitutes a different roster or a unit marker', () => {
    const roster = { namespace: 'reader', downloadId: 'roster' } as JournalChange;
    expect(activeMarker(roster, { id: 'roster' })).toBe(true);
    expect(activeMarker(roster, { id: 'other' })).toBe(false);
    expect(activeMarker({ ...leased, downloadId: 'roster' }, { id: 'visit' })).toBe(false);
  });
});
