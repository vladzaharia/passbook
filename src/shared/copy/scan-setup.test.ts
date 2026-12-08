import { describe, expect, it } from 'vitest';
import { SCAN_SETUP_PRESET_IDS } from '../scan-setup-preset-ids.ts';
import { PRESET_SPECS } from '../scan-setup-presets.ts';
import { SCAN_SETUP_PRESET_LABELS, scanSetupPresetLabel } from './scan-setup.ts';

describe('SCAN_SETUP_PRESET_LABELS', () => {
  it('names every setup preset id once, and the spec reads its label from here', () => {
    expect(Object.keys(SCAN_SETUP_PRESET_LABELS)).toEqual([...SCAN_SETUP_PRESET_IDS]);
    for (const id of SCAN_SETUP_PRESET_IDS) {
      expect(SCAN_SETUP_PRESET_LABELS[id].length).toBeGreaterThan(0);
      expect(PRESET_SPECS[id].label).toBe(SCAN_SETUP_PRESET_LABELS[id]);
    }
    expect(new Set(Object.values(SCAN_SETUP_PRESET_LABELS)).size).toBe(9);
  });
  it('names an id this build does not know neutrally', () => {
    expect(scanSetupPresetLabel('venue')).toBe(SCAN_SETUP_PRESET_LABELS.venue);
    expect(scanSetupPresetLabel('stadium')).toBe('Preset');
  });
});
