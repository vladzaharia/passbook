import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { BLOCKED_MARKERS } from '../../../blocked-markers.ts';
import { OPEN_A_DOOR_COPY as c } from '../../../copy/rehearsal-open-a-door.ts';
import { PENDING_SCANNER_TARGETS, SCANNER_TARGETS } from '../../../scanner-targets.ts';
import { lesson } from './lesson.ts';

const scan = resolve(import.meta.dirname, '../../../../web/scan');
/** Whether a scanner source file renders `data-testid="<id>"`, as a literal or a quoted branch of the attribute. */
function renders(id: string): boolean {
  const attr = new RegExp(`data-testid=(?:"${id}"|\\{[^\\n]*['"]${id}['"])`);
  const walk = (dir: string): boolean =>
    readdirSync(dir, { withFileTypes: true }).some((e) => {
      const path = resolve(dir, e.name);
      if (e.isDirectory()) return walk(path);
      return (
        /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) && attr.test(readFileSync(path, 'utf8'))
      );
    });
  return walk(scan);
}

describe('open-a-door', () => {
  const steps = lesson.chapters.flatMap((c) => c.steps);

  it('points only at scanner ids it can find, or ids still pending', () => {
    for (const id of new Set(steps.map((s) => s.target)))
      expect([...SCANNER_TARGETS, ...PENDING_SCANNER_TARGETS]).toContain(id);
    for (const id of SCANNER_TARGETS) expect(renders(id), id).toBe(true);
  });

  it('lists a pending id only while the scanner does not render it', () => {
    for (const id of PENDING_SCANNER_TARGETS) expect(renders(id), id).toBe(false);
    expect(renders('no-such-testid')).toBe(false);
  });

  it('keeps every step outside the Console', () => {
    expect(steps.every((s) => s.in === 'outside')).toBe(true);
  });

  it('holds back only what has not landed', () => {
    const held = lesson.chapters.filter((c) => c.blockedUntil).map((c) => c.blockedUntil);
    expect(held).toEqual(['marker:call-manager-1349', 'marker:livecode-pill-cf6']);
    for (const h of held)
      expect(BLOCKED_MARKERS.has((h as string).slice('marker:'.length))).toBe(true);
  });

  it('never needs a camera: every check-in step is typed', () => {
    const typed = steps.filter((s) => s.target === 'stage-inputs' && s.kind === 'do');
    expect(typed.length).toBeGreaterThanOrEqual(4);
  });

  describe('checks', () => {
    const NOW = 1_000_000;
    const PASS = 'pass-alex';
    const row = (over: Record<string, unknown>) => ({
      id: String(Math.random()),
      passId: PASS,
      kind: 'check_in',
      outcome: 'ok',
      undoneAt: null,
      at: NOW + 10,
      ...over,
    });
    const snap = (rows: Record<string, unknown>[], startedAt: number | null = NOW): Snapshot => ({
      route: { id: '/', params: {} },
      clicked: new Set(),
      fields: {},
      open: [],
      entities: { 'scan-result': rows } as unknown as Snapshot['entities'],
      refs: {
        kit: { 'pass:door-alex': PASS, 'pass:door-maya': 'pass-maya' },
        context: {},
        made: {},
      },
      next: false,
      startedAt: startedAt ?? undefined,
    });
    const step = (title: string) => {
      const s = steps.find((x) => x.title === title);
      if (!s?.check) throw new Error(`no check on ${title}`);
      return s.check;
    };
    const alexStep = step(c.open.alexTitle);
    const againStep = step(c.result.againTitle);
    const undoStep = step(c.result.undoTitle);

    it('ticks Alex on a live check-in', () => {
      expect(evaluate(alexStep, snap([row({})])).ok).toBe(true);
    });

    it('does not count an undo row as a check-in', () => {
      expect(evaluate(alexStep, snap([row({ kind: 'undo' })])).ok).toBe(false);
    });

    it('ticks the undo step on a check-in undone since the start', () => {
      expect(evaluate(undoStep, snap([row({})])).ok).toBe(false);
      expect(evaluate(undoStep, snap([row({ undoneAt: NOW - 1 })])).ok).toBe(false);
      expect(evaluate(undoStep, snap([row({ undoneAt: NOW + 20 })])).ok).toBe(true);
    });

    it('fails closed on the undo step with no start stamp', () => {
      expect(evaluate(undoStep, snap([row({})], null)).ok).toBe(false);
      expect(evaluate(undoStep, snap([row({ undoneAt: NOW - 1 })], null)).ok).toBe(true);
    });

    it('does not tick "again" after the undo without a second check-in', () => {
      const undone = [row({ undoneAt: NOW + 20 })];
      expect(evaluate(againStep, snap(undone)).ok).toBe(false);
      expect(evaluate(againStep, snap([...undone, row({ at: NOW + 30 })])).ok).toBe(true);
    });

    it('never ticks from the scans of a kept kit', () => {
      expect(evaluate(alexStep, snap([row({ at: NOW - 1 })])).ok).toBe(false);
      expect(evaluate(alexStep, snap([row({ at: NOW - 1 })], null)).ok).toBe(true);
    });

    it("keeps one learner's scans off another pass", () => {
      expect(evaluate(alexStep, snap([row({ passId: 'pass-maya' })])).ok).toBe(false);
    });
  });
});
