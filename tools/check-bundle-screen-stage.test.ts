import { describe, expect, it } from 'vitest';
import {
  ERROR_RIG_MARKER,
  ERROR_SCENE_PATTERN,
  SCREEN_RIG_MARKER,
  SCREEN_SCENE_PATTERN,
  SCREEN_STAGE_MARKER,
  screenStageAssets,
} from './check-bundle.ts';

const run = (files: Record<string, string>, entry: string[] = []) =>
  screenStageAssets((u) => files[u] ?? '', Object.keys(files), entry);
const scene = (slug: string) => `e.scene(\`${slug}\`,{});`;

describe('check-bundle: screen stage', () => {
  it('passes a build with no screen stage at all', () => {
    const out = run({ '/assets/index.js': 'x' }, ['/assets/index.js']);
    expect(out.errors).toEqual([]);
    expect(out.scenes).toEqual({});
  });

  it('passes lazy stage, rig and scene chunks of any size, outside the entry', () => {
    const out = run(
      {
        '/assets/index.js': 'x',
        '/assets/stage.js': `log("${SCREEN_STAGE_MARKER}");${'a'.repeat(200_000)}`,
        '/assets/rig.js': `S.${SCREEN_RIG_MARKER}=1;`,
        '/assets/a.js': scene('screen-mq-react'),
        '/assets/b.js': scene('screen-lb-wave'),
        '/assets/err.js': `g.${ERROR_RIG_MARKER};${scene('not-found')}`,
      },
      ['/assets/index.js'],
    );
    expect(out.errors).toEqual([]);
    expect(Object.keys(out.scenes).sort()).toEqual(['screen-lb-wave', 'screen-mq-react']);
  });

  it('keeps the two scene patterns apart', () => {
    const text = `${scene('screen-mq-react')}${scene('offline')}`;
    expect([...text.matchAll(ERROR_SCENE_PATTERN)].map((m) => m[1])).toEqual(['offline']);
    expect([...text.matchAll(SCREEN_SCENE_PATTERN)].map((m) => m[1])).toEqual(['screen-mq-react']);
  });

  it('fails a stage, rig or scene in an entry', () => {
    for (const body of [
      `${SCREEN_STAGE_MARKER}`,
      `x.${SCREEN_RIG_MARKER}=1`,
      scene('screen-mq-react'),
    ]) {
      const out = run({ '/assets/index.js': body }, ['/assets/index.js']);
      expect(out.errors.some((e) => e.includes('in the entry'))).toBe(true);
    }
  });

  it('fails a scene in the stage or rig chunk', () => {
    const out = run({
      '/assets/stage.js': `log("${SCREEN_STAGE_MARKER}");${scene('screen-mq-react')}`,
      '/assets/rig.js': `S.${SCREEN_RIG_MARKER}=1;${scene('screen-lb-2up')}`,
    });
    expect(out.errors).toHaveLength(2);
    expect(Object.keys(out.scenes).sort()).toEqual(['screen-lb-2up', 'screen-mq-react']);
  });

  it('fails two scenes in one chunk', () => {
    const out = run({ '/assets/two.js': scene('screen-a') + scene('screen-b') });
    expect(out.errors).toEqual(['/assets/two.js carries screen scenes screen-a+screen-b']);
  });

  it('fails a chunk shared with the error stage', () => {
    for (const shared of [ERROR_RIG_MARKER, scene('gone')]) {
      const out = run({ '/assets/mix.js': `${shared}${SCREEN_STAGE_MARKER}` });
      expect(out.errors.some((e) => e.includes('base rig only'))).toBe(true);
    }
  });
});
