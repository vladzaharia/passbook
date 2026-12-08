import { describe, expect, it } from 'vitest';
import { SCREEN_SCENES_MAP, slugsFor } from './scene-map.ts';

describe('screen scene map', () => {
  it('names only screen- slugs', () => {
    for (const scenes of Object.values(SCREEN_SCENES_MAP)) {
      for (const slug of slugsFor(scenes)) expect(slug).toMatch(/^screen-/);
    }
  });

  it('lists rest scenes first, then the reactions, once each', () => {
    expect(
      slugsFor({ rest: ['screen-a', 'screen-b'], react: 'screen-r', help: 'screen-r' }),
    ).toEqual(['screen-a', 'screen-b', 'screen-r']);
  });
});
