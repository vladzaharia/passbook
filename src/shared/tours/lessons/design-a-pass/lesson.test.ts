import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

const steps = lesson.chapters.flatMap((c) => c.steps);

describe('design-a-pass', () => {
  it('is five chapters that sum to its minutes', () => {
    expect(lesson.id).toBe('design-a-pass');
    expect(lesson.chapters).toHaveLength(5);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('needs a capability and the template kit, never a role', () => {
    expect(lesson.needs.caps).toEqual(['templates:author']);
    expect(lesson.chapters[0]?.needs).toEqual(['template']);
  });

  const snap = (over: Partial<Snapshot>): Snapshot => ({
    route: { id: '/admin/o/$orgId/templates/$templateId_/design', params: {} },
    clicked: new Set(),
    fields: {},
    open: [],
    entities: {},
    refs: { kit: { template: 'tpl1' }, context: {}, made: {} },
    next: false,
    ...over,
  });
  const save = steps.at(-1)?.check;
  const row = {
    id: 'tpl1:v2',
    templateId: 'tpl1',
    tier: true,
    tierBound: true,
    memberTier: true,
    goal: 8,
  };
  const ok = (rows: Record<string, unknown>[]) => {
    if (!save) throw new Error('no save step');
    return evaluate(save, snap({ entities: { 'template-version': rows } })).ok;
  };

  it('ticks Save on a version with the Tier field, the bound input and goal 8', () => {
    expect(ok([row])).toBe(true);
  });

  it('does not tick on a version that misses any change, or on another template', () => {
    expect(ok([])).toBe(false);
    expect(ok([{ ...row, tier: false }])).toBe(false);
    expect(ok([{ ...row, tierBound: false }])).toBe(false);
    expect(ok([{ ...row, memberTier: false }])).toBe(false);
    expect(ok([{ ...row, goal: 10 }])).toBe(false);
    expect(ok([{ ...row, templateId: 'other' }])).toBe(false);
  });

  it('checks the colors by the typed value, not by name', () => {
    const fix = steps.find((s) => s.title === 'Fix it')?.check;
    if (!fix) throw new Error('no fix step');
    const fields = (v: string) => ({ 'dz-color-text': { value: v, checked: false } });
    expect(evaluate(fix, snap({ fields: fields('#fff0d0') })).ok).toBe(false);
    expect(evaluate(fix, snap({ fields: fields('#2b1d0e') })).ok).toBe(true);
  });
});
