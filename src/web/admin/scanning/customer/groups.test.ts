import { describe, expect, it } from 'vitest';
import { CUSTOMER_GROUP_SPECS, SCREEN_KEYS } from './groups.ts';

const at = (level: string) =>
  CUSTOMER_GROUP_SPECS.filter((s) => s.levels.includes(level as 'org')).map((s) => s.key);

describe('customer groups by level', () => {
  it('setup and device take every group', () => {
    const all = ['modules', 'verdict', 'words', 'routes', 'timing', ...SCREEN_KEYS];
    expect(at('setup')).toEqual(all);
    expect(at('device')).toEqual(all);
  });

  it('a session takes the words and the Screen group, nothing else', () => {
    expect(at('session')).toEqual(['words', 'sound', 'buddy', 'scenes', 'brightness']);
  });

  it('the Screen group is Sound, Buddy, Scenes, Brightness in that order', () => {
    expect(SCREEN_KEYS).toEqual(['sound', 'buddy', 'scenes', 'brightness']);
  });
});
