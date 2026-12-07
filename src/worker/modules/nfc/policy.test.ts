import { describe, expect, it } from 'vitest';
import {
  assertSessionLevel,
  type Confirm,
  doorConfirm,
  sessionTakesType,
  strongerConfirm,
  type TagTypeFacts,
  typeFit,
} from './policy.ts';

const type = (over: Partial<TagTypeFacts> = {}): TagTypeFacts => ({
  id: 'ty-1',
  name: 'Wristband',
  use: 'member',
  confirm: 'none',
  templateIds: [],
  ...over,
});
const rank = { none: 0, staff: 1, manager: 2 } as const;
const CONFIRMS: Confirm[] = ['none', 'staff', 'manager'];

describe('the door policy matrix', () => {
  it.each([
    [undefined, null, true],
    [undefined, type(), true],
    [[], null, false],
    [[], type(), false],
    [['standard'], null, true],
    [['standard'], type(), false],
    [['ty-1'], type(), true],
    [['ty-1'], null, false],
    [['ty-2', 'standard'], type(), false],
    [['ty-2', 'ty-1'], type(), true],
  ] as const)('session types %j takes type %j: %s', (types, t, takes) => {
    expect(sessionTakesType(types, t)).toBe(takes);
  });

  it.each([
    // [type templates, template, uses, type use, fit]
    [[], 't1', undefined, 'member', 'ok'],
    [['t1'], 't1', undefined, 'member', 'ok'],
    [['t2'], 't1', undefined, 'member', 'template'],
    [['t1', 't2'], 't2', ['member'], 'member', 'ok'],
    [[], 't1', ['staff'], 'member', 'use'],
    [[], 't1', ['staff', 'member'], 'member', 'ok'],
    [[], 't1', ['visitor'], 'staff', 'use'],
    [['t2'], 't1', ['staff'], 'staff', 'template'],
  ] as const)(
    'templates %j, pass of %s taking %j, type of use %s: %s',
    (templateIds, template, uses, use, fit) => {
      expect(typeFit(type({ templateIds, use }), template, uses)).toBe(fit);
    },
  );

  it('Standard is a member tag on any template', () => {
    expect(typeFit(null, 't1', undefined)).toBe('ok');
    expect(typeFit(null, 't1', ['member', 'staff'])).toBe('ok');
    expect(typeFit(null, 't1', ['staff'])).toBe('use');
  });

  it.each(CONFIRMS.flatMap((a) => CONFIRMS.map((b) => [a, b] as const)))(
    'the stronger of %s and %s',
    (a, b) => {
      const expected = rank[a] >= rank[b] ? a : b;
      expect(strongerConfirm(a, b)).toBe(expected);
    },
  );

  it.each(
    (['uid', 'sun'] as const).flatMap((system) =>
      [null, ...CONFIRMS].flatMap((own) =>
        [undefined, ...CONFIRMS].map((session) => [system, own, session] as const),
      ),
    ),
  )('%s tag, type confirm %s, session confirmBasic %s', (system, own, session) => {
    const t = own === null ? null : type({ confirm: own });
    // The session rule binds Basic tags only; the type's own confirm always applies.
    const fromType = own === null ? 'none' : own;
    const fromSession = system === 'uid' ? (session ?? 'none') : 'none';
    const expected = rank[fromType] >= rank[fromSession] ? fromType : fromSession;
    expect(doorConfirm(t, system, session, false)).toBe(expected);
    // Unattended, an unset confirmBasic defaults to a staff check on a Basic tag; an explicit value stands.
    const unattended =
      system === 'uid' && session === undefined ? strongerConfirm(fromType, 'staff') : expected;
    expect(doorConfirm(t, system, session, true)).toBe(unattended);
  });

  const BOTH = ['basic-nfc', 'secure-nfc'] as const;
  const SECURE = ['live', 'secure-nfc'] as const;
  const NONE = ['live', 'typed'] as const;
  it.each([
    ['uid', undefined, true],
    ['uid', BOTH, true],
    ['uid', SECURE, false],
    ['uid', NONE, false],
    ['sun', undefined, true],
    ['sun', BOTH, true],
    ['sun', SECURE, true],
    ['sun', NONE, false],
    ['sun', ['live', 'basic-nfc'], false],
  ] as const)('a %s tag where the door accepts %j binds: %s', (system, kinds, ok) => {
    const set = kinds && [...kinds];
    const names: readonly string[] = kinds ?? [];
    if (ok) expect(() => assertSessionLevel(set, system)).not.toThrow();
    else
      expect(() => assertSessionLevel(set, system)).toThrow(
        expect.objectContaining({
          code:
            kinds === NONE
              ? 'TAGS_OFF'
              : names.includes('basic-nfc') && !names.includes('secure-nfc')
                ? 'TAG_NOT_ACCEPTED'
                : 'TAG_SECURE_REQUIRED',
        }),
      );
  });

  it('a Basic-only door refusing a TrueTag does not say tags are off', () => {
    expect(() => assertSessionLevel(['basic-nfc'], 'sun')).toThrow(
      "This door doesn't take this tag.",
    );
  });
});
