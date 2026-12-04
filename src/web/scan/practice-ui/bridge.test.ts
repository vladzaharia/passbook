import { describe, expect, it } from 'vitest';
import type { ScanState } from '../machine/types.ts';
import { answerBetween, exitsBetween, HELD_MS } from './bridge.ts';

const st = (o: Record<string, unknown>) =>
  ({
    started: true,
    camera: 'live',
    loop: { s: 'ready' },
    recent: [],
    overlay: null,
    ...o,
  }) as unknown as ScanState;
const verdict = (since: number) => st({ loop: { s: 'verdict', since } });

describe('exitsBetween', () => {
  it('camera live once started', () => {
    expect(exitsBetween(st({ started: false }), st({}), 0)).toContain('camera_live');
  });
  it('verdict, then dismissed, held only after 3 s', () => {
    expect(exitsBetween(st({}), verdict(0), 0)).toContain('verdict');
    expect(exitsBetween(verdict(0), st({}), HELD_MS - 1)).not.toContain('held_3s');
    expect(exitsBetween(verdict(0), st({}), HELD_MS)).toEqual(['dismissed', 'held_3s']);
  });
  it('lookup closed', () => {
    expect(exitsBetween(st({ overlay: 'lookup' }), st({}), 0)).toContain('lookup_closed');
  });
});

describe('answerBetween', () => {
  const ok = { outcome: { kind: 'ok' } };
  it('a new ok entry is let_in', () => {
    expect(answerBetween(verdict(0), st({ recent: [ok] }))).toBe('let_in');
  });
  it('otherwise not_let_in', () => {
    expect(answerBetween(verdict(0), st({}))).toBe('not_let_in');
  });
  it('null when no verdict closed', () => {
    expect(answerBetween(st({}), st({}))).toBeNull();
  });
});
