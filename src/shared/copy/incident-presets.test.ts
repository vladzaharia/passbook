import { describe, expect, it } from 'vitest';
import { INCIDENT_PRESETS } from './incident-presets.ts';

describe('incident presets', () => {
  it('never name the product or an organization', () => {
    for (const p of INCIDENT_PRESETS) {
      expect(`${p.title} ${p.note}`, p.id).not.toMatch(/passbook/i);
    }
  });
});
