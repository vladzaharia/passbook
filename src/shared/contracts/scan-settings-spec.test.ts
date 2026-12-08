import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BRIGHTNESS_GROUP,
  BRIGHTNESS_KINDS,
  BUDDY_GROUP,
  checkPresetReplaces,
  GroupKeySchema,
  type GroupSpec,
  overlappingPaths,
  SCENES_GROUP,
  SCENES_KINDS,
  shownGroups,
} from './scan-settings-view.ts';

const spec = (key: string, paths: string[], extra: Partial<GroupSpec> = {}): GroupSpec =>
  ({
    key,
    section: 'verdict',
    paths,
    levels: ['org', 'setup', 'session', 'device'],
    presetable: true,
    schema: z.unknown(),
    ...extra,
  }) as GroupSpec;

/** Verdict, Words and Routes share the stored `verdict` parent but never a path. */
const verdict = spec('verdict', ['verdict.style', 'verdict.layout']);
const words = spec('words', ['verdict.slots'], {
  section: 'words',
  pathsAt: { session: ['customer.verdict.words'] },
});
const routes = spec('routes', ['verdict.routes'], { section: 'routes' });
const networks = {
  key: 'networks',
  section: 'input',
  paths: ['security.networks'],
  levels: ['org', 'session'],
  security: 'cidr_subset',
  presetable: false,
  schema: z.array(z.string()),
} as const satisfies GroupSpec;

describe('GroupSpec', () => {
  it('types a security group as never presetable and never a template level', () => {
    // @ts-expect-error a security group cannot be presetable
    const presetable: GroupSpec = { ...networks, presetable: true };
    // @ts-expect-error a template never sets a security group
    const templated: GroupSpec = { ...networks, levels: ['org', 'template'] };
    expect([presetable.key, templated.key]).toEqual(['networks', 'networks']);
  });
});

describe('Buddy and scenes', () => {
  it('scenes is a non-presetable Org, Session and Device group on guest screens only', () => {
    const scenes: GroupSpec = SCENES_GROUP;
    expect(scenes.presetable).toBe(false);
    expect(scenes.levels).toEqual(['org', 'session', 'device']);
    expect(GroupKeySchema.parse(scenes.key)).toBe('scenes');
    expect(scenes.schema.safeParse('lively').success).toBe(true);
    expect(scenes.schema.safeParse('loud').success).toBe(false);
    expect(SCENES_KINDS).toEqual(['customer', 'kiosk']);
  });

  it('drops scenes from a draft while Buddy is off', () => {
    const keys = (draft: Record<string, unknown>) =>
      shownGroups([BUDDY_GROUP, SCENES_GROUP, verdict], draft).map((s) => s.key);
    expect(keys({ buddy: false })).toEqual(['buddy', 'verdict']);
    expect(keys({ buddy: true })).toEqual(['buddy', 'scenes', 'verdict']);
    expect(keys({})).toEqual(['buddy', 'scenes', 'verdict']);
  });
});

describe('Brightness', () => {
  it('is a non-presetable Org, Session and Device group on the screens that own a backlight', () => {
    const brightness: GroupSpec = BRIGHTNESS_GROUP;
    expect(brightness.presetable).toBe(false);
    expect(brightness.levels).toEqual(['org', 'session', 'device']);
    expect(BRIGHTNESS_KINDS).toEqual(['customer', 'kiosk']);
    expect(brightness.schema.safeParse({ mode: 'fixed', fixed: 60 }).success).toBe(true);
    expect(brightness.schema.safeParse({ mode: 'dim' }).success).toBe(false);
    expect(overlappingPaths([BUDDY_GROUP, SCENES_GROUP, BRIGHTNESS_GROUP])).toEqual([]);
  });
});

describe('checkPresetReplaces', () => {
  const specs = [verdict, words, routes, SCENES_GROUP, networks];

  it('lets a preset fill presetable groups', () => {
    expect(checkPresetReplaces(specs, { id: 'v3', replaces: ['verdict', 'words'] })).toEqual([]);
  });

  it('fails a security group, a non-presetable group and an unknown group', () => {
    expect(
      checkPresetReplaces(specs, { id: 'museum', replaces: ['networks', 'scenes', 'hologram'] }),
    ).toEqual([
      'museum: networks is a security group',
      'museum: scenes is not presetable',
      'museum: no group hologram',
    ]);
  });
});

describe('checkPresetReplaces at a level', () => {
  it('fails a group not stored at the level the preset applies at', () => {
    const preset = { id: 'v3', replaces: ['verdict'] };
    expect(checkPresetReplaces([{ ...verdict, levels: ['session'] }], preset, 'device')).toEqual([
      'v3: verdict is not stored at device',
    ]);
    expect(checkPresetReplaces([{ ...verdict, levels: ['session'] }], preset, 'session')).toEqual(
      [],
    );
  });
});

describe('overlappingPaths', () => {
  it('keeps Verdict, Words and Routes apart under one stored parent', () => {
    expect(overlappingPaths([verdict, words, routes, BUDDY_GROUP, SCENES_GROUP])).toEqual([]);
  });

  it('finds a group that owns another’s path or its parent', () => {
    const whole = spec('verdictAll', ['verdict']);
    expect(overlappingPaths([verdict, routes, whole])).toEqual([
      ['verdict', 'verdictAll'],
      ['routes', 'verdictAll'],
    ]);
  });

  it('compares the paths each level stores, at shared levels only', () => {
    const sessionWords = spec('sessionWords', ['other'], {
      pathsAt: { session: ['customer.verdict.words'] },
    });
    expect(overlappingPaths([words, sessionWords])).toEqual([['words', 'sessionWords']]);
    const orgOnly = spec('orgOnly', ['verdict.routes'], { levels: ['org'] });
    const deviceOnly = spec('deviceOnly', ['verdict.routes'], { levels: ['device'] });
    expect(overlappingPaths([orgOnly, deviceOnly])).toEqual([]);
  });
});
