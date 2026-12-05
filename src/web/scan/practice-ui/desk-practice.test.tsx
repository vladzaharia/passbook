import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { initialState } from '../machine/initial-state.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { useDeskExits } from '../operator/workspace/use-desk-exits.ts';
import { createPracticeStore } from '../practice/store.ts';
import {
  createDeskBridge,
  DeskSignalContext,
  NO_SIGNAL,
  useDeskBusy,
  useDeskSignal,
} from './desk-signal.tsx';
import { usePracticeLayer } from './practice-layer.tsx';

const newStore = (mode: 'test' | 'live' = 'test') => {
  const t = { now: 1_000 };
  const store = createPracticeStore({
    sync: { send: async () => undefined },
    now: () => t.now,
    mode,
    inKit: (code) => code.startsWith('practice-'),
  });
  return { store, t };
};
const done = (store: ReturnType<typeof newStore>['store']) => store.getSnapshot().run.stepsDone;

describe.each(['keys', 'touch'] as const)('Desk practice round, %s', () => {
  it('walks the chapters from the Desk own signals and records chapter 7 skipped', () => {
    const { store, t } = newStore();
    const { signal } = createDeskBridge(store, () => t.now);
    store.startRun({ round: 'desk', run: 'round' });
    // 1 Find someone: open the record, check in, undo (the last two come from the scan machine).
    signal.emit('record_open');
    store.dispatch({ type: 'exit', exit: 'checked_in', now: t.now });
    store.dispatch({ type: 'exit', exit: 'undone', now: t.now });
    expect(done(store)).toContain('desk.find');
    // 2 Scan: a verdict, then the reader.
    store.scanned('practice-p1');
    store.dispatch({ type: 'exit', exit: 'verdict', now: t.now });
    signal.emit('reader_open');
    expect(done(store)).toContain('desk.scan');
    // 3 Problems: the answer is the choice made on the real row.
    signal.answer('let_in');
    expect(done(store)).toContain('desk.problems');
    expect(store.getSnapshot().run.lastAnswer).toBe('let_in');
    // 4 Who is in: open the list, mark out.
    signal.emit('panel_open');
    signal.emit('marked_out');
    expect(done(store)).toContain('desk.whos_in');
    // 5 Family, 6 Notes.
    store.dispatch({ type: 'exit', exit: 'checked_in', now: t.now });
    expect(done(store)).toContain('desk.family');
    signal.emit('note_saved');
    expect(done(store)).toContain('desk.notes');
    // 7 Accepted passes has no panel yet: skipped, not done.
    store.dispatch({ type: 'skip', now: t.now });
    const run = store.getSnapshot().run;
    expect(run.skipped).toContain('desk.accepted');
    expect(run.stepsDone).not.toContain('desk.accepted');
    // 8 Your turn counts four practice scans.
    for (let i = 0; i < 4; i++) store.scanned('practice-p1');
    expect(store.getSnapshot().run.status).toBe('finished');
    expect(done(store)).toContain('desk.your_turn');
  });

  it('does not advance on the wrong exit and answers only a call step', () => {
    const { store, t } = newStore();
    const { signal } = createDeskBridge(store, () => t.now);
    store.startRun({ round: 'desk', run: 'round' });
    signal.emit('note_saved');
    signal.answer('not_let_in');
    expect(done(store)).toEqual([]);
  });
});

describe('Desk practice exit rules', () => {
  it('ends on a real code and on a Live session', () => {
    const a = newStore();
    a.store.startRun({ round: 'desk', run: 'round' });
    a.store.scanned('real-code');
    expect(a.store.getSnapshot().run.endedBy).toBe('foreign_code');
    const b = newStore('live');
    b.store.startRun({ round: 'desk', run: 'round' });
    expect(b.store.getSnapshot().run.status).not.toBe('running');
  });

  it('waits on an open note or PIN dialog, hearing only the combined busy', () => {
    const { store, t } = newStore();
    const dispatch = vi.spyOn(store, 'dispatch');
    const bridge = createDeskBridge(store, () => t.now);
    bridge.signal.busy('note', true);
    bridge.setBase(true);
    bridge.signal.busy('note', false);
    expect(dispatch.mock.calls.map(([e]) => e)).toEqual([{ type: 'busy', on: true, now: t.now }]);
    bridge.setBase(false);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'busy', on: false, now: t.now });
  });
});

describe('Desk signal hooks', () => {
  it('is a no-op by default', () => {
    const { result } = renderHook(() => useDeskSignal());
    expect(result.current).toBe(NO_SIGNAL);
    expect(() => result.current.emit('record_open')).not.toThrow();
  });

  it('holds the run while a note or PIN is open and lets go after', () => {
    const busy = vi.fn();
    const wrap = ({ children }: { children: ReactNode }) => (
      <DeskSignalContext.Provider value={{ ...NO_SIGNAL, busy }}>
        {children}
      </DeskSignalContext.Provider>
    );
    const { rerender, unmount } = renderHook(({ on }) => useDeskBusy('note', on), {
      wrapper: wrap,
      initialProps: { on: true },
    });
    expect(busy).toHaveBeenLastCalledWith('note', true);
    rerender({ on: false });
    expect(busy).toHaveBeenLastCalledWith('note', false);
    unmount();
  });

  it('emits record_open and panel_open on the rising edge only', () => {
    const emit = vi.fn();
    const wrap = ({ children }: { children: ReactNode }) => (
      <DeskSignalContext.Provider value={{ ...NO_SIGNAL, emit }}>
        {children}
      </DeskSignalContext.Provider>
    );
    const { rerender } = renderHook((p: { recordOpen: boolean; view: string }) => useDeskExits(p), {
      wrapper: wrap,
      initialProps: { recordOpen: false, view: 'problems' },
    });
    expect(emit).not.toHaveBeenCalled();
    rerender({ recordOpen: true, view: 'problems' });
    rerender({ recordOpen: true, view: 'problems' });
    expect(emit.mock.calls).toEqual([['record_open']]);
    rerender({ recordOpen: true, view: 'inside' });
    expect(emit.mock.calls).toEqual([['record_open'], ['panel_open']]);
  });
});

describe('the Desk practice layer', () => {
  const session = (mode: 'live' | 'test') =>
    ({ scanner: { mode }, staff: { id: 'a' } }) as unknown as ScanSession;
  const setup = (mode: 'live' | 'test') => {
    const api = { request: vi.fn().mockResolvedValue([]) } as unknown as ScanApi;
    const s = initialState(0);
    const store = createMemoryKeyValue();
    return renderHook(() =>
      usePracticeLayer({ api, session: session(mode), s, now: () => 0, store, round: 'desk' }),
    );
  };

  it('does nothing on a Live session: no signal, no coach, no offer, a disabled menu item', async () => {
    const { result } = setup('live');
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.signal).toBe(NO_SIGNAL);
    expect(result.current.coach).toBeNull();
    expect(result.current.offer).toBeNull();
    expect(result.current.chip).toBeNull();
    expect(result.current.menuItem?.note).toBe('Practice needs a test scanner.');
  });

  it('hides the offer and the menu item while the kit is not served', async () => {
    const { result } = setup('test');
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.signal).toBe(NO_SIGNAL);
    expect(result.current.offer).toBeNull();
    expect(result.current.menuItem).toBeNull();
  });
});
