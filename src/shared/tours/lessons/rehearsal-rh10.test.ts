import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../web/ui/lesson/evaluate.ts';
import type { Check } from '../lesson-types.ts';
import { lesson as manage } from './manage-a-pass/lesson.ts';
import { lesson as send } from './send-messages/lesson.ts';

const snap = (over: Partial<Snapshot>): Snapshot => ({
  route: { id: '/admin/messages', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: {},
  refs: { kit: {}, context: {}, made: {} },
  next: false,
  ...over,
});
const steps = (l: typeof manage) => l.chapters.flatMap((c) => c.steps);
const checkOf = (l: typeof manage, target: string, from = 0) => {
  const s = steps(l)
    .filter((x) => x.target === target)
    .at(from);
  if (!s) throw new Error(`no step for ${target}`);
  return s.check as Check;
};

describe('the two lessons', () => {
  it('sum their chapter minutes and name their paths and caps', () => {
    for (const l of [manage, send]) {
      expect(l.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(l.minutes);
    }
    expect(manage.needs.caps).toEqual(['passes:operate']);
    expect(send.needs.caps).toEqual(['passes:operate', 'messages:manage']);
    expect(manage.paths).toEqual(['launch-a-pass']);
    expect(send.paths).toEqual(['message-holders']);
  });

  it('watches only its own server-observed kinds', () => {
    const kinds = (l: typeof manage) =>
      [...JSON.stringify(l.chapters).matchAll(/"entity":"([a-z-]+)"/g)].map((m) => m[1]);
    expect(new Set(kinds(manage))).toEqual(new Set(['pass-action']));
    expect(new Set(kinds(send))).toEqual(new Set(['broadcast', 'message-rule']));
  });
});

describe('manage-a-pass checks', () => {
  const did = (type: string) => ({ 'pass-action': [{ id: 'a', type }] });

  it('ticks save only on an edit, and update-devices only on an update', () => {
    const save = checkOf(manage, 'pass-notify', 1);
    expect(evaluate(save, snap({ entities: did('rotate') })).ok).toBe(false);
    expect(evaluate(save, snap({ entities: did('edit') })).ok).toBe(true);
    const update = checkOf(manage, 'pass-act-update');
    expect(evaluate(update, snap({ entities: did('edit') })).ok).toBe(false);
    expect(evaluate(update, snap({ entities: did('update') })).ok).toBe(true);
  });

  it('ticks rotate, void and unvoid each on its own action', () => {
    for (const t of ['rotate', 'void', 'unvoid'] as const) {
      const c = checkOf(manage, `pass-act-${t}`);
      expect(evaluate(c, snap({ entities: did(t) })).ok).toBe(true);
      expect(evaluate(c, snap({ entities: did('edit') })).ok).toBe(false);
    }
  });

  it('needs the learner to be on the kit pass for the first step', () => {
    const c = checkOf(manage, 'pass-tab-devices');
    const refs = { kit: { 'pass:alex': 'p1' }, context: {}, made: {} };
    const route = (passId: string) => ({
      route: { id: '/admin/o/$orgId/passes/$passId', params: { orgId: 'o1', passId } },
    });
    const on = { fields: { 'pass-tab-devices': { value: '', checked: true } } };
    expect(evaluate(c, snap({ refs, ...route('p2'), ...on })).ok).toBe(false);
    expect(evaluate(c, snap({ refs, ...route('p1'), ...on })).ok).toBe(true);
  });
});

describe('send-messages checks', () => {
  it('confirms a send only for a sent or partly sent message, and marks it', () => {
    const c = checkOf(send, 'msg-send', 1);
    const ent = (state: string, type = 'message') => ({ broadcast: [{ id: 'b', type, state }] });
    expect(evaluate(c, snap({ entities: ent('draft') })).ok).toBe(false);
    expect(evaluate(c, snap({ entities: ent('sent', 'change') })).ok).toBe(false);
    const done = evaluate(c, snap({ entities: ent('sent') }));
    expect(done.ok).toBe(true);
    expect(done.marks).toEqual([{ name: 'message', kind: 'broadcast', id: 'b' }]);
  });

  it('ticks the rule only for a rule the learner made, and marks it', () => {
    const last = send.chapters[1]?.steps.at(-1)?.check as Check;
    expect(evaluate(last, snap({})).ok).toBe(false);
    const done = evaluate(
      last,
      snap({ entities: { 'message-rule': [{ id: 'r', type: 'rule' }] } }),
    );
    expect(done.marks).toEqual([{ name: 'rule', kind: 'message-rule', id: 'r' }]);
  });

  it('cancels only the scheduled change it made', () => {
    const last = send.chapters[2]?.steps.at(-1)?.check as Check;
    const refs = { kit: {}, context: {}, made: { change: 'mine' } };
    const other = { broadcast: [{ id: 'other', type: 'change', state: 'cancelled' }] };
    expect(evaluate(last, snap({ entities: other, refs })).ok).toBe(false);
    const mine = { broadcast: [{ id: 'mine', type: 'change', state: 'cancelled' }] };
    expect(evaluate(last, snap({ entities: mine, refs })).ok).toBe(true);
  });

  it('checks the rule text against the copy it asks for', () => {
    const c = checkOf(send, 'rule-when', 1);
    expect(
      evaluate(c, snap({ fields: { 'rule-text': { value: 'nope', checked: false } } })).ok,
    ).toBe(false);
  });
});

/** Every `data-tour` id a lesson names must be rendered by the page source it points at. */
describe('anchors are rendered', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? walk(join(dir, e.name))
        : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name)
          ? [join(dir, e.name)]
          : [],
    );
  const src = [walk('src/web/admin/messages'), walk('src/web/admin/passes/detail')]
    .flat()
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  const ids = (l: typeof manage) => {
    const found = new Set<string>();
    const text = JSON.stringify(l.chapters);
    for (const m of text.matchAll(/"(?:target|field)":"((?:msg|rule|pass)-[a-z-]+)"/g))
      found.add(m[1] as string);
    return [...found];
  };
  const rendered = (id: string) => {
    if (src.includes(`data-tour="${id}"`) || src.includes(`data-tour={kit ? '${id}'`)) return true;
    if (id.startsWith('pass-tab-'))
      return (
        src.includes(['data-tour={`pass-tab-$', '{value}`}'].join('')) &&
        src.includes(`['${id.slice(9)}',`)
      );
    if (id.startsWith('pass-act-'))
      return src.includes(['data-tour={`pass-act-$', '{d.id}`}'].join(''));
    return false;
  };

  it.each([...ids(manage), ...ids(send)])('%s', (id) => {
    expect(rendered(id)).toBe(true);
  });
});

describe('send-messages audience step', () => {
  it('points at the learner own kit template and ticks only on it', () => {
    const step = steps(send).find((x) => x.title === 'Audience');
    expect(step?.target).toBe('msg-kit-template');
    const check = checkOf(send, 'msg-kit-template');
    const field = (checked: boolean) => ({ 'msg-kit-template': { value: 'on', checked } });
    expect(evaluate(check, snap({ fields: field(false) })).ok).toBe(false);
    expect(evaluate(check, snap({ fields: field(true) })).ok).toBe(true);
    // A colleague's identically named card has no such anchor, so its box never ticks the step.
    expect(
      evaluate(check, snap({ fields: { 'msg-templates': { value: '', checked: true } } })).ok,
    ).toBe(false);
  });
});
