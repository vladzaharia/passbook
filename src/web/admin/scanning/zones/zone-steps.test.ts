import { describe, expect, it } from 'vitest';
import { gym } from './test-fixtures.ts';
import { emptyZoneDraft, withTrack } from './zone-draft.ts';
import { zoneStepSummary } from './zone-steps.tsx';

describe('zoneStepSummary', () => {
  it('names a zone with its parent, or alone at the top', () => {
    const named = { ...emptyZoneDraft(gym.id), name: ' Pool ' };
    expect(zoneStepSummary(named, [gym], false, 'zone')).toBe('Pool in Gym');
    expect(zoneStepSummary({ ...named, parentId: '' }, [gym], true, 'zone')).toBe('Pool');
    expect(zoneStepSummary(emptyZoneDraft(), [gym], true, 'zone')).toBeUndefined();
  });

  it('reads occupancy as Off, No cap or a cap', () => {
    const base = emptyZoneDraft();
    expect(zoneStepSummary({ ...base, track: false }, [], true, 'occupancy')).toBe('Off');
    const tracked = withTrack(base, true);
    expect(zoneStepSummary({ ...tracked, capacity: null }, [], true, 'occupancy')).toBe('No cap');
    expect(zoneStepSummary({ ...tracked, capacity: 1200 }, [], true, 'occupancy')).toBe(
      'Cap 1,200',
    );
  });
});
