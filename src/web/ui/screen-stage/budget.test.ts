import { describe, expect, it } from 'vitest';
import { sceneStroke } from './budget.ts';

describe('sceneStroke', () => {
  it('is 1.25 units of a 72-unit art height', () => {
    expect(sceneStroke(144, 1)).toBe(2.5);
    expect(sceneStroke(288, 2)).toBe(5);
  });

  it('never drops below 1.5 device px', () => {
    expect(sceneStroke(40, 1)).toBe(1.5);
    expect(sceneStroke(40, 3)).toBeCloseTo(0.6944, 3);
    expect(sceneStroke(20, 3)).toBe(0.5);
  });
});
