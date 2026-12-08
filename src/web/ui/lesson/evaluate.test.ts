import { describe, expect, it } from 'vitest';
import type { Check } from '../../../shared/tours/lesson-types.ts';
import { entityKinds, evaluate, resolveRef, type Snapshot } from './evaluate.ts';

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  route: { id: '/admin/templates/$id', params: { id: 't1' } },
  clicked: new Set(['save']),
  fields: {
    name: { value: 'Gym pass', checked: false },
    empty: { value: '  ', checked: false },
    agree: { value: 'on', checked: true },
  },
  open: [
    { kind: 'dialog', targets: ['create'], wizardStep: 2 },
    { kind: 'menu', targets: [], wizardStep: null },
  ],
  entities: {
    template: [
      { id: 'a', name: 'Gym pass', archived: false, version: 1 },
      { id: 'b', name: 'Gym pass', archived: false, version: 2 },
      { id: 'c', name: 'Other', archived: true, version: 1 },
    ],
  },
  refs: { kit: { template: 'tk' }, context: { deviceId: 'd1' }, made: { tpl: 'a' } },
  next: false,
  ...over,
});

const ok = (c: Check, s = snap()) => evaluate(c, s).ok;

describe('route', () => {
  it.each([
    [{ route: '/admin/templates/$id' }, true],
    [{ route: '/admin/passes' }, false],
    [{ route: '/admin/templates/$id', params: { id: 't1' } }, true],
    [{ route: '/admin/templates/$id', params: { id: 't2' } }, false],
    [{ route: '/admin/templates/$id', params: { id: { made: 'tpl' } } }, false],
    [{ route: '/admin/templates/$id', params: { id: { context: 'deviceId' } } }, false],
    [{ route: '/admin/templates/$id', params: { id: { kit: 'nothing' } } }, false],
  ] as const)('%j is %s', (check, want) => {
    expect(ok(check as Check)).toBe(want);
  });

  it('matches a param to a ref', () => {
    const s = snap({ refs: { kit: {}, context: {}, made: { tpl: 't1' } } });
    expect(ok({ route: '/admin/templates/$id', params: { id: { made: 'tpl' } } }, s)).toBe(true);
  });
});

describe('clicked, next', () => {
  it('reads the clicks of this step', () => {
    expect(ok({ clicked: 'save' })).toBe(true);
    expect(ok({ clicked: 'cancel' })).toBe(false);
  });

  it('next is true once the person pressed it', () => {
    expect(ok({ next: true })).toBe(false);
    expect(ok({ next: true }, snap({ next: true }))).toBe(true);
  });
});

describe('field picks', () => {
  const radios = (raw: string) =>
    snap({ fields: { tile: { value: 'Corner Coffee kit abc123', checked: true, raw } } });
  it('ticks only the tile whose id is the learner kit, not a colleague tile of the same name', () => {
    const check: Check = { field: 'tile', picks: { kit: 'template' } };
    expect(ok(check, radios('tk'))).toBe(true);
    expect(ok(check, radios('colleague'))).toBe(false);
    expect(ok(check, radios(''))).toBe(false);
    expect(ok({ field: 'tile', picks: { kit: 'nothing' } }, radios('tk'))).toBe(false);
  });
});

describe('field', () => {
  it.each([
    [{ field: 'missing' }, false],
    [{ field: 'name' }, true],
    [{ field: 'name', equals: 'Gym pass' }, true],
    [{ field: 'name', equals: 'gym' }, false],
    [{ field: 'name', matches: '^Gym' }, true],
    [{ field: 'name', matches: '^Pass' }, false],
    [{ field: 'name', filled: true }, true],
    [{ field: 'empty', filled: true }, false],
    [{ field: 'agree', checked: true }, true],
    [{ field: 'name', checked: true }, false],
    [{ field: 'name', checked: false }, true],
    [{ field: 'name', equals: 'Gym pass', matches: 'pass$', filled: true, checked: false }, true],
  ] as const)('%j is %s', (check, want) => {
    expect(ok(check as Check)).toBe(want);
  });
});

describe('open', () => {
  it.each([
    [{ open: 'dialog' }, true],
    [{ open: 'sheet' }, false],
    [{ open: 'menu' }, true],
    [{ open: 'dialog', target: 'create' }, true],
    [{ open: 'dialog', target: 'other' }, false],
    [{ open: 'dialog', wizardStep: 2 }, true],
    [{ open: 'dialog', wizardStep: 1 }, false],
    [{ open: 'dialog', target: 'create', wizardStep: 2 }, true],
  ] as const)('%j is %s', (check, want) => {
    expect(ok(check as Check)).toBe(want);
  });
});

describe('entity', () => {
  it('matches rows by equality and counts them against min', () => {
    expect(ok({ entity: 'template', where: { name: 'Gym pass' } })).toBe(true);
    expect(ok({ entity: 'template', where: { name: 'Gym pass' }, min: 2 })).toBe(true);
    expect(ok({ entity: 'template', where: { name: 'Gym pass' }, min: 3 })).toBe(false);
    expect(ok({ entity: 'template', where: { name: 'Nope' } })).toBe(false);
    expect(ok({ entity: 'template', where: { archived: true, version: 1 } })).toBe(true);
    expect(ok({ entity: 'template', where: { name: 'Gym pass', version: 3 } })).toBe(false);
    expect(ok({ entity: 'template', where: { name: 'Nope' }, min: 0 })).toBe(true);
  });

  it('matches null, and with since drops rows before the lesson began', () => {
    const rows = [
      { id: 'a', at: 50, undoneAt: null },
      { id: 'b', at: 150, undoneAt: 160 },
      { id: 'c', at: 150, undoneAt: null },
    ];
    const withRows = (startedAt?: number) =>
      ({ ...snap(), entities: { template: rows }, startedAt }) as ReturnType<typeof snap>;
    const live = { entity: 'template', where: { undoneAt: null }, since: 'at' } as const;
    expect(evaluate({ ...live, min: 2 }, withRows(100)).ok).toBe(false);
    expect(evaluate(live, withRows(100)).ok).toBe(true);
    expect(evaluate({ ...live, min: 2 }, withRows(undefined)).ok).toBe(true);
    expect(evaluate({ ...live, where: { id: 'a', undoneAt: null } }, withRows(100)).ok).toBe(false);
  });

  it('a kind with no rows never matches', () => {
    expect(ok({ entity: 'pass', where: { id: 'x' } })).toBe(false);
  });

  it('resolves refs in where; an unset ref fails the check', () => {
    expect(ok({ entity: 'template', where: { id: { made: 'tpl' } } })).toBe(true);
    expect(ok({ entity: 'template', where: { id: { made: 'none' } } })).toBe(false);
    expect(ok({ entity: 'template', where: { id: { kit: 'template' } } })).toBe(false);
    expect(resolveRef({ context: 'deviceId' }, snap())).toBe('d1');
    expect(resolveRef({ kit: 'template' }, snap())).toBe('tk');
    expect(resolveRef({ made: 'none' }, snap())).toBeUndefined();
  });

  it('marks the first matching row', () => {
    expect(
      evaluate({ entity: 'template', where: { name: 'Gym pass' }, mark: 'tpl' }, snap()),
    ).toMatchInlineSnapshot(`
      {
        "marks": [
          {
            "id": "a",
            "kind": "template",
            "name": "tpl",
          },
        ],
        "ok": true,
      }
    `);
  });

  it('marks nothing when the row has no string id', () => {
    const s = snap({ entities: { template: [{ id: 7, name: 'x' }] } });
    expect(evaluate({ entity: 'template', where: { name: 'x' }, mark: 'm' }, s)).toEqual({
      ok: true,
      marks: [],
    });
    const none = snap();
    expect(
      evaluate({ entity: 'template', where: { name: 'Nope' }, min: 0, mark: 'm' }, none),
    ).toEqual({ ok: true, marks: [] });
  });
});

describe('all, any', () => {
  const tpl: Check = { entity: 'template', where: { id: 'a' }, mark: 'one' };
  const pass: Check = { entity: 'template', where: { id: 'b' }, mark: 'two' };

  it('all needs every part and gathers their marks', () => {
    expect(evaluate({ all: [tpl, pass, { clicked: 'save' }] }, snap())).toMatchInlineSnapshot(`
      {
        "marks": [
          {
            "id": "a",
            "kind": "template",
            "name": "one",
          },
          {
            "id": "b",
            "kind": "template",
            "name": "two",
          },
        ],
        "ok": true,
      }
    `);
    expect(ok({ all: [tpl, { clicked: 'cancel' }] })).toBe(false);
    expect(evaluate({ all: [tpl, { clicked: 'cancel' }] }, snap()).marks).toEqual([]);
  });

  it('any takes the first part that holds, with its marks', () => {
    expect(evaluate({ any: [{ clicked: 'cancel' }, pass, tpl] }, snap()).marks).toEqual([
      { name: 'two', kind: 'template', id: 'b' },
    ]);
    expect(ok({ any: [{ clicked: 'cancel' }, { next: true }] })).toBe(false);
  });
});

describe('entityKinds', () => {
  it('lists the kinds a check reads, through all and any', () => {
    expect(entityKinds(undefined)).toEqual([]);
    expect(entityKinds({ clicked: 'x' })).toEqual([]);
    expect(entityKinds({ entity: 'template', where: {} })).toEqual(['template']);
    expect(
      entityKinds({
        all: [
          { entity: 'pass', where: {} },
          { any: [{ entity: 'api-key', where: {} }, { next: true }] },
        ],
      }),
    ).toEqual(['pass', 'api-key']);
  });
});
