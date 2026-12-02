import { describe, expect, it } from 'vitest';
import { archiveBrandConfirm, retireAppleIdConfirm } from './confirms-brands.ts';

describe('brand confirms', () => {
  it('retires a brand ID, typed', () => {
    const c = retireAppleIdConfirm({ passTypeId: 'pass.mobile.passbook.henrys', passes: 340 });
    expect(c).toMatchObject({
      title: 'Retire this Apple ID?',
      confirmLabel: 'Retire',
      typed: true,
    });
    expect(c.description).toBe(
      'New passes sign with pass.mobile.passbook.henrys. 340 passes keep working.',
    );
  });
  it("names PassBook's ID for the org's own", () => {
    const c = retireAppleIdConfirm({ passTypeId: 'x', passes: 1, fallbackBrands: 2 });
    expect(c.description).toBe(
      "New passes sign with PassBook's ID, including 2 brands. 1 pass keeps working.",
    );
  });
  it('archives untyped', () => {
    expect(archiveBrandConfirm('Summit')).toMatchObject({
      confirmLabel: 'Archive brand',
      typed: false,
    });
  });
});
