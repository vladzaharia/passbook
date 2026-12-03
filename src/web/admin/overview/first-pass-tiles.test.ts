import { describe, expect, it } from 'vitest';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';
import { templateSummary } from '../passes/test-fixtures.ts';
import { pickTiles } from './first-pass-tiles.tsx';

const bp = (slug: string, name: string, over: Record<string, unknown> = {}) =>
  templateSummary({
    id: `baked:starter-${slug}`,
    orgId: null,
    orgName: null,
    name,
    blueprint: true,
    ...over,
  }) as TemplateSummaryDto;

const access = { family: { id: 'access', label: 'Access' } };

describe('pickTiles', () => {
  it('lets a usual start stand for its family, one tile per family', () => {
    const names = pickTiles([
      bp('access-card', 'Access card', { ...access, variant: 'Card' }),
      bp('monthly-pass', 'Monthly pass', { ...access, variant: 'Monthly' }),
      bp('coupon', 'Coupon'),
      bp('guest-pass', 'Guest pass', { ...access, variant: 'Guest' }),
    ]).map((b) => b.name);
    expect(names).toEqual(['Monthly pass', 'Coupon']);
  });

  it('falls back to the first variant of a family with no usual start', () => {
    const names = pickTiles([
      bp('guest-pass', 'Guest pass', { ...access, variant: 'Guest' }),
      bp('access-card', 'Access card', { ...access, variant: 'Card' }),
    ]).map((b) => b.name);
    expect(names).toEqual(['Access card']);
  });
});
