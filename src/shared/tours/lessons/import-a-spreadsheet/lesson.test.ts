import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluate, type Row, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

const steps = lesson.chapters.flatMap((c) => c.steps);
const snap = (over: Partial<Snapshot>): Snapshot => ({
  route: { id: '/admin/o/$orgId/passes/', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: {},
  refs: { kit: {}, context: {}, made: {} },
  next: false,
  ...over,
});
const stepWith = (needle: string) => {
  const s = steps.find((x) => JSON.stringify(x.check).includes(needle));
  if (!s?.check) throw new Error(`no step with ${needle}`);
  return s.check;
};
const imp = (state: string, undone = false): Row => ({ id: 'i1', state, undone });
const slots = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, slot: i + 1 }));

describe('import-a-spreadsheet', () => {
  it('has four chapters that sum to its minutes', () => {
    expect(lesson.chapters).toHaveLength(4);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('needs the template kit piece and a capability, never a role', () => {
    expect(lesson.chapters[0]?.needs).toEqual(['template']);
    expect(lesson.needs.caps).toContain('passes:operate');
  });

  it('ticks Add the file only on an import made since the start', () => {
    const check = stepWith('"pass-import","where":{},"min":1');
    const route = { id: '/admin/o/$orgId/passes/import/$importId', params: { importId: 'i1' } };
    expect(evaluate(check, snap({ route })).ok).toBe(false);
    expect(evaluate(check, snap({ route, entities: { 'pass-import': [imp('mapping')] } })).ok).toBe(
      true,
    );
    expect(evaluate(check, snap({ entities: { 'pass-import': [imp('mapping')] } })).ok).toBe(false);
  });

  it('ticks Check the rows on ready, and Issue on done', () => {
    const rows = stepWith('"state":"ready"');
    expect(evaluate(rows, snap({ entities: { 'pass-import': [imp('checking')] } })).ok).toBe(false);
    expect(evaluate(rows, snap({ entities: { 'pass-import': [imp('ready')] } })).ok).toBe(true);
    const issue = stepWith('"mark":"p1"');
    const done = { 'pass-import': [imp('done')] };
    expect(evaluate(issue, snap({ entities: done })).ok).toBe(false);
    expect(evaluate(issue, snap({ entities: { ...done, 'import-pass': slots(3) } })).ok).toBe(true);
  });

  it('marks every imported pass as practice, so Discard removes them', () => {
    const issue = stepWith('"mark":"p1"');
    const done = { 'pass-import': [imp('done')] };
    const marks = (n: number) =>
      evaluate(issue, snap({ entities: { ...done, 'import-pass': slots(n) } })).marks.map(
        (m) => `${m.kind}:${m.id}`,
      );
    expect(marks(3)).toEqual(['import-pass:p1', 'import-pass:p2', 'import-pass:p3']);
    expect(marks(1)).toEqual(['import-pass:p1']);
  });

  it('ticks Undo only once the import is undone', () => {
    const undo = stepWith('"undone":true');
    expect(evaluate(undo, snap({ entities: { 'pass-import': [imp('done')] } })).ok).toBe(false);
    expect(evaluate(undo, snap({ entities: { 'pass-import': [imp('done', true)] } })).ok).toBe(
      true,
    );
  });

  it('anchors only to ids the import pages render', () => {
    const src = [
      '../../../../web/admin/passes/list-create-actions.tsx',
      '../../../../web/admin/passes/import/import-wizard.tsx',
      '../../../../web/admin/passes/import/source-step.tsx',
      '../../../../web/admin/passes/import/undo-card.tsx',
    ]
      .map((p) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), p), 'utf8'))
      .join('\n');
    for (const id of new Set(steps.map((s) => s.target)))
      expect(src, id).toContain(`data-tour="${id}"`);
  });
});
