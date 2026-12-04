import { describe, expect, it } from 'vitest';
import { viewOfOrgPlan, viewOfValues } from './limits.ts';
import { planFixture } from './plan-fixtures.ts';

describe('plan view features', () => {
  it('names NFC and API by option, not as one bundled value', () => {
    const plan = planFixture({
      features: [
        { key: 'apple', level: null },
        { key: 'nfc', level: 'secure' },
        { key: 'api', level: 'full' },
      ],
    });
    const features = viewOfOrgPlan(plan).features;
    expect(features).toEqual(
      expect.arrayContaining(['Basic NFC tags', 'Secure NFC tags', 'API read', 'API write']),
    );
    expect(features).not.toContain('NFC tags');
    expect(features.join()).not.toMatch(/read only|Copy-proof/);
  });

  it('lists only the held options', () => {
    const features = viewOfOrgPlan(
      planFixture({
        features: [
          { key: 'nfc', level: 'basic' },
          { key: 'api', level: 'read' },
        ],
      }),
    ).features;
    expect(features).toContain('Basic NFC tags');
    expect(features).toContain('API read');
    expect(features).not.toContain('Secure NFC tags');
    expect(features).not.toContain('API write');
  });

  it('shows a plan tile NFC by option too', () => {
    expect(viewOfValues({ nfc: 'secure' }).features).toEqual(
      expect.arrayContaining(['Basic NFC tags', 'Secure NFC tags']),
    );
    expect(viewOfValues({}).features.join()).not.toMatch(/NFC/);
  });
});
