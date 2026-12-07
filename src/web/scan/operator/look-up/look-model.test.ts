import { describe, expect, it } from 'vitest';
import type { IdentifyRecord } from '../../../../shared/contracts/scan-identify.ts';
import type { IdentifyResult } from '../../machine/identify-state.ts';
import {
  addLook,
  checkInTarget,
  entryOf,
  LOG_MAX,
  mergeLooks,
  noteBody,
  offlineKind,
} from './look-model.ts';

const pass = (passId: string, allowed: boolean) => ({
  passId,
  title: 'Season',
  status: 'active' as const,
  validity: { from: null, until: null },
  inNow: null,
  actions: [{ id: 'check_in' as const, label: 'Check in', allowed }],
});
const record = (...passes: ReturnType<typeof pass>[]): IdentifyRecord => ({
  holder: { title: 'Maya', subtitle: null, photoUrl: null, display: null },
  passes,
  recent: [],
});

describe('entryOf', () => {
  it('keeps an identified person', () => {
    const result = { id: 'a', at: 5, outcome: 'identified', record: record(pass('p1', true)) };
    expect(entryOf(result as IdentifyResult)).toEqual({
      id: 'a',
      at: 5,
      title: 'Maya',
      passId: 'p1',
    });
  });
  it('keeps nothing for a miss or a refusal', () => {
    expect(entryOf({ id: 'a', at: 5, outcome: 'not_found' } as IdentifyResult)).toBeNull();
    expect(
      entryOf({ id: 'a', at: 5, outcome: 'refused', reason: 'voided' } as IdentifyResult),
    ).toBeNull();
  });
});

describe('addLook', () => {
  it('puts the newest first, drops repeats and caps the log', () => {
    let log = addLook([], { id: 'a', at: 1, title: 'A', passId: null });
    log = addLook(log, { id: 'b', at: 2, title: 'B', passId: null });
    expect(log.map((r) => r.id)).toEqual(['b', 'a']);
    expect(addLook(log, { id: 'a', at: 1, title: 'A', passId: null })).toEqual(log);
    for (let i = 0; i < LOG_MAX + 5; i++)
      log = addLook(log, { id: `x${i}`, at: 10 + i, title: 'X', passId: null });
    expect(log).toHaveLength(LOG_MAX);
  });
});

describe('checkInTarget', () => {
  it('is the one pass that may be checked in, and none when there are several', () => {
    expect(checkInTarget(record(pass('p1', false), pass('p2', true)))).toBe('p2');
    expect(checkInTarget(record(pass('p1', false)))).toBeNull();
    expect(checkInTarget(record(pass('p1', true), pass('p2', true)))).toBeNull();
  });
});

describe('offlineKind', () => {
  it('reads the list', () => {
    const base = { listed: true, status: 'active' as const, state: null, listAt: 1 };
    expect(offlineKind(base)).toBe('listed');
    expect(offlineKind({ ...base, listAt: null })).toBe('nolist');
    expect(offlineKind({ ...base, listed: false, status: null })).toBe('unlisted');
    expect(offlineKind({ ...base, status: 'voided' })).toBe('voided');
    expect(offlineKind({ ...base, status: 'removed' })).toBe('removed');
  });
});

describe('noteBody', () => {
  it('trims, and refuses empty or long text', () => {
    expect(noteBody('  hi ', 140)).toBe('hi');
    expect(noteBody('   ', 140)).toBeNull();
    expect(noteBody('x'.repeat(141), 140)).toBeNull();
  });
});

describe('mergeLooks', () => {
  it('orders scans and looks newest first', () => {
    const rows = mergeLooks(
      [{ at: 10 }, { at: 30 }],
      [{ id: 'a', at: 20, title: 'A', passId: null }],
    );
    expect(rows.map((r) => ('item' in r ? r.item.at : r.entry.at))).toEqual([30, 20, 10]);
  });
});
