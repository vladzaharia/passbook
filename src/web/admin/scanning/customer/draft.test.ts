import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/web/ui/settings/index.ts';
import { EMPTY_DRAFT, resetGroup, saveBody, setGroup } from './draft.ts';

const group = (key: string, source: string, value: unknown) => ({
  key,
  source,
  value,
  parentValue: null,
  parentSource: 'org',
});

const base = {
  level: 'device',
  revision: 3,
  presets: [],
  groups: [
    group('modules', 'device', [{ kind: 'hours', on: true, position: 0 }]),
    group('verdict', 'device', { style: 'v2', layout: 'wide' }),
    group('words', 'org', { in: 'Welcome in' }),
  ],
} as unknown as SettingsView;
const AT = { level: 'device', sessionId: 's', deviceId: 'd' } as const;

const overrides = {
  follows: ['d2'],
  display: {
    other: 1,
    customer: {
      brightness: 0.4,
      futureKey: { a: 1 },
      modules: [{ kind: 'hours', on: true, position: 0 }],
      verdict: { style: 'v2', layout: 'wide' },
    },
  },
};

describe('saveBody', () => {
  it('keeps stored brightness, an unknown key and the other overrides on a modules-only save', () => {
    const draft = setGroup(EMPTY_DRAFT, 'modules', [{ kind: 'hours', on: false, position: 0 }]);
    const body = saveBody(AT, base, draft, overrides, 3) as {
      overrides: typeof overrides;
      revision: number;
    };
    expect(body.revision).toBe(3);
    expect(body.overrides.follows).toEqual(['d2']);
    expect(body.overrides.display.other).toBe(1);
    expect(body.overrides.display.customer).toEqual({
      ...overrides.display.customer,
      modules: [{ kind: 'hours', on: false, position: 0 }],
    });
  });

  it('writes only the changed verdict key and drops the keys of a reset group', () => {
    const changed = setGroup(EMPTY_DRAFT, 'verdict', { style: 'v5', layout: 'wide' });
    const a = saveBody(AT, base, changed, overrides) as unknown as { overrides: typeof overrides };
    expect(a.overrides.display.customer.verdict).toEqual({ style: 'v5', layout: 'wide' });
    const b = saveBody(
      AT,
      base,
      resetGroup(base, EMPTY_DRAFT, 'verdict'),
      overrides,
    ) as unknown as {
      overrides: typeof overrides;
    };
    expect(b.overrides.display.customer.verdict).toBeUndefined();
    expect(b.overrides.display.customer.brightness).toBe(0.4);
  });

  it('merges a session words edit into the stored customer block', () => {
    const at = { level: 'session', sessionId: 's' } as const;
    const sessionBase = {
      ...base,
      level: 'session',
      groups: [group('words', 'org', {})],
    } as unknown as SettingsView;
    const draft = setGroup(EMPTY_DRAFT, 'words', { in: 'Hi', welcome: 'Hello' });
    const body = saveBody(at, sessionBase, draft, { brightness: 0.2 }) as {
      settings: { customer: Record<string, unknown> };
    };
    expect(body.settings.customer).toEqual({
      brightness: 0.2,
      welcome: 'Hello',
      verdict: { words: { in: 'Hi' } },
    });
  });
});
