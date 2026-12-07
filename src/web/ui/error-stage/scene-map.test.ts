import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_SLUGS } from '@/shared/errors/slugs.ts';
import { SCENE_SLUGS, sceneFor } from './scene-map.ts';

const root = resolve(import.meta.dirname, '../../../..');

describe('scene map', () => {
  it('maps every error slug to one of the twelve scenes', () => {
    for (const slug of ERROR_SLUGS) expect(SCENE_SLUGS).toContain(sceneFor(slug));
  });

  it('keeps a scene on its own slug and borrows only for the eleven without one', () => {
    for (const slug of SCENE_SLUGS) expect(sceneFor(slug)).toBe(slug);
    expect(ERROR_SLUGS.filter((s) => !(SCENE_SLUGS as readonly string[]).includes(s))).toHaveLength(
      11,
    );
  });

  it('has a source file and six stills for each scene', () => {
    for (const slug of SCENE_SLUGS) {
      expect(existsSync(resolve(root, `assets/error-scenes/scenes/${slug}.js`)), slug).toBe(true);
      for (const theme of ['light', 'dark'])
        for (const size of ['wide', 'mid', 'narrow'])
          expect(
            existsSync(resolve(root, `public/error-stills/${slug}-${theme}-${size}.png`)),
            `${slug} ${theme} ${size}`,
          ).toBe(true);
    }
  });
});
