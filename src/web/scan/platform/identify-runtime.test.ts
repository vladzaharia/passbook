import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { loadMode, modeKey, saveMode } from '../machine/mode-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { connectIdentify } from './identify-runtime.ts';

const session = (staffId: string) =>
  ({
    scanner: { id: 'S1' },
    staff: { id: staffId },
    identify: { allowed: true, start: 'check_in' },
  }) as unknown as ScanSession;

beforeEach(() => sessionStorage.clear());

describe('connectIdentify', () => {
  it('a staff switch resets, then applies the new staff member stored mode', () => {
    saveMode(modeKey('S1', 'B'), 'identify');
    saveMode(modeKey('S1', 'A'), 'identify');
    let current = session('A');
    const dispatch = vi.fn((e: { type: string }) => {
      // The reset's persist runs against the leaving member.
      if (e.type === 'identify.reset') saveMode(modeKey('S1', 'A'), null);
    });
    const wired = connectIdentify({
      store: { dispatch } as never,
      api: { syncNotes: vi.fn() } as never,
      meta: createMemoryKeyValue(),
      clock: { now: () => 1 } as never,
      session: () => current,
    });
    dispatch.mockClear();
    current = session('B');
    wired.update(current);
    expect(dispatch.mock.calls.map((c) => c[0].type)).toEqual([
      'identify.reset',
      'identify.access',
    ]);
    expect(dispatch.mock.calls[1]?.[0]).toMatchObject({ stored: 'identify' });
    expect(loadMode(modeKey('S1', 'B'))).toBe('identify');
    expect(loadMode(modeKey('S1', 'A'))).toBeNull();
  });

  it('the same staff member keeps the state: no reset', () => {
    const dispatch = vi.fn();
    const wired = connectIdentify({
      store: { dispatch } as never,
      api: { syncNotes: vi.fn() } as never,
      meta: createMemoryKeyValue(),
      clock: { now: () => 1 } as never,
      session: () => session('A'),
    });
    dispatch.mockClear();
    wired.update(session('A'));
    expect(dispatch.mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual([
      'identify.access',
    ]);
  });
});
