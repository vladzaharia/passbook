import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { COPY } from './copy.ts';
import { lesson } from './lesson.ts';

const steps = lesson.chapters.flatMap((c) => c.steps);
const dialog = (...targets: string[]) => [{ kind: 'dialog' as const, targets, wizardStep: null }];
const snap = (over: Partial<Snapshot>): Snapshot => ({
  route: { id: '/admin/o/$orgId/members/', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: {},
  refs: { kit: {}, context: {}, made: {} },
  next: false,
  ...over,
});
const at = (i: number) => {
  const check = steps[i]?.check;
  if (!check) throw new Error(`no check at ${i}`);
  return check;
};

describe('invite-a-member', () => {
  it('is one chapter that sums to its minutes', () => {
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('marks exactly one practice invitation, to an example.com address, and needs no kit piece', () => {
    expect(JSON.stringify(lesson).match(/"mark"/g)).toHaveLength(1);
    expect(lesson.chapters.every((c) => !c.needs?.length)).toBe(true);
    expect(COPY.email).toMatch(/@example\.com$/);
    expect(lesson.needs?.caps).toContain('members:manage');
  });

  it('ticks the last step only on a pending invitation to that address', () => {
    const last = at(steps.length - 1);
    const row = { id: 'i1', email: COPY.email };
    expect(evaluate(last, snap({})).ok).toBe(false);
    expect(
      evaluate(last, snap({ entities: { invite: [{ id: 'i2', email: 'x@corp.test' }] } })).ok,
    ).toBe(false);
    expect(evaluate(last, snap({ entities: { invite: [row] } })).ok).toBe(true);
  });

  it('ticks each step on the wizard state, in order', () => {
    expect(evaluate(at(0), snap({})).ok).toBe(false);
    expect(evaluate(at(0), snap({ open: dialog('mb-email') })).ok).toBe(true);
    expect(evaluate(at(1), snap({})).ok).toBe(false);
    expect(evaluate(at(1), snap({ open: dialog('mb-role') })).ok).toBe(true);
    expect(evaluate(at(2), snap({})).ok).toBe(false);
    expect(evaluate(at(2), snap({ clicked: new Set(['mb-role']) })).ok).toBe(true);
    expect(evaluate(at(3), snap({ next: true })).ok).toBe(true);
    expect(evaluate(at(4), snap({ open: dialog('mb-review') })).ok).toBe(true);
  });

  it('runs only in Test and never ticks the address step on a typed address', () => {
    expect(lesson.testOnly).toBe(true);
    expect(JSON.stringify(at(1))).not.toContain('"any"');
  });

  it('anchors only to ids the members and invite pages render', () => {
    const src = [
      '../../../../web/admin/orgs/members-page.tsx',
      '../../../../web/admin/orgs/email-chips.tsx',
      '../../../../web/admin/orgs/member-invite.tsx',
      '../../../../web/admin/users/invite/invite-wizard.tsx',
    ]
      .map((p) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), p), 'utf8'))
      .join('\n');
    for (const id of new Set(steps.map((s) => s.target)))
      expect(src, id).toContain(`data-tour="${id}"`);
  });
});
