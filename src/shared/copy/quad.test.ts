import { expect, it } from 'vitest';
import { QUAD_COPY } from './quad.ts';

it('names the code once and describes two groups of four', () => {
  expect(QUAD_COPY.name).toBe('QuadCode');
  expect(QUAD_COPY.reading).toContain('two groups of four');
});
