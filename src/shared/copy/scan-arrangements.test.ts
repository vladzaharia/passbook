import { describe, expect, it } from 'vitest';
import { ARRANGEMENT_KEYS } from '../scan-arrangements.ts';
import {
  ARRANGEMENT_LABEL_IDS,
  ARRANGEMENT_LABELS,
  arrangementLabel,
} from './scan-arrangements.ts';

describe('ARRANGEMENT_LABELS', () => {
  it('names every live arrangement id', () => {
    for (const key of ARRANGEMENT_KEYS) expect(ARRANGEMENT_LABEL_IDS).toContain(key);
  });
  it('has one distinct, non-empty label per id, nine in all', () => {
    const labels = ARRANGEMENT_LABEL_IDS.map((id) => ARRANGEMENT_LABELS[id]);
    expect(labels).toHaveLength(9);
    for (const label of labels) expect(label.trim().length).toBeGreaterThan(0);
    expect(new Set(labels).size).toBe(labels.length);
    expect(Object.keys(ARRANGEMENT_LABELS).sort()).toEqual([...ARRANGEMENT_LABEL_IDS].sort());
  });
  it('names an id this build does not know neutrally', () => {
    expect(arrangementLabel('split')).toBe(ARRANGEMENT_LABELS.split);
    expect(arrangementLabel('hologram')).toBe('Preset');
  });
});
