import { describe, expect, it, vi } from 'vitest';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { specDesignOf } from './pdf-spec.ts';
import { specInput } from './pdf-spec-input.ts';
import { paper, pass, sheet } from './prints-scene-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('./prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});

const spec = () => specDesignOf(paper()) as PrintDesign;
const input = (over: Parameters<typeof sheet>[1] = {}) =>
  specInput(pass, sheet('Night', over), spec(), 'Pacific/Auckland');

describe('the claim link reaches the engine', () => {
  it('is passed when the sheet carries a claim base', () => {
    expect(input({ claimBase: 'https://passbook.example' } as never).links).toEqual({
      claimBase: 'https://passbook.example',
    });
  });
  it('is absent otherwise', () => {
    expect(input().links).toBeUndefined();
  });
});
