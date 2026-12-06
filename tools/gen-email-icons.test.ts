import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import brands from '../assets/brands/brands.json' with { type: 'json' };
import { BRAND_IDS } from '../src/generated/brand-marks.ts';
import { PLAN_ICONS, ROW_ICONS } from '../src/generated/plan-icons.ts';
import { brandIconPath, EMAIL_BRAND_EXCLUDED } from '../src/shared/email-art.ts';

const emailDir = (kind: string) => resolve(import.meta.dirname, '../public/email', kind);
const expected = (ids: string[]) => ids.flatMap((id) => [`${id}-2x.png`, `${id}-3x.png`]).sort();

describe('email icon PNGs', () => {
  it('ship the PassBook mark per scheme and density', () => {
    expect(readdirSync(emailDir('mark')).sort()).toEqual([
      'passbook-dark-2x.png',
      'passbook-dark-3x.png',
      'passbook-light-2x.png',
      'passbook-light-3x.png',
    ]);
  });

  it('match the plan icons', () => {
    expect(readdirSync(emailDir('plans')).sort()).toEqual(expected(Object.keys(PLAN_ICONS)));
  });

  it('match the row icons', () => {
    expect(readdirSync(emailDir('rows')).sort()).toEqual(expected(Object.keys(ROW_ICONS)));
  });

  it('match the feature brands, one ticket icon each', () => {
    expect(readdirSync(emailDir('brands')).sort()).toEqual(
      expected(BRAND_IDS.filter((id) => !EMAIL_BRAND_EXCLUDED.includes(id))),
    );
    for (const id of BRAND_IDS) {
      for (const d of [2, 3] as const) {
        expect(brandIconPath(id, d)).toBe(`/email/brands/${id}-${d}x.png`);
      }
    }
  });

  it('cover every brand in brands.json', () => {
    for (const b of brands.brands) expect(BRAND_IDS as readonly string[]).toContain(b.id);
  });
});
