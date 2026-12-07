import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { fixtureOutcome, states } from '../machine/fixtures.test-support.ts';
import { fakeDeps } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { ScanStoreContext } from '../machine/use-scan-machine.ts';
import { SheetActions } from './sheet-actions.tsx';

function show(props: Partial<Parameters<typeof SheetActions>[0]>) {
  const store = createScanStore(fakeDeps().deps, states.ready());
  const dispatch = vi.spyOn(store, 'dispatch');
  const wrap = ({ children }: { children: ReactNode }) => (
    <ScanStoreContext.Provider value={store}>{children}</ScanStoreContext.Provider>
  );
  const view = render(<SheetActions outcome={fixtureOutcome('ok', null, {})} {...props} />, {
    wrapper: wrap,
  });
  return { dispatch, view };
}

describe('the result sheet actions', () => {
  it('draw nothing without a result', () => {
    const { view } = show({ outcome: null });
    expect(view.container.innerHTML).toBe('');
  });
  it('an ok result offers Undo and Recent, and only those', () => {
    const onUndo = vi.fn();
    const onRecent = vi.fn();
    show({ onUndo, onRecent });
    fireEvent.click(screen.getByTestId('scan-strip-undo'));
    fireEvent.click(screen.getByTestId('scan-recent-open'));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(onRecent).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('dock-primary')).toBeNull();
  });
  it('leave out Undo when nothing can be undone', () => {
    show({ onRecent: vi.fn() });
    expect(screen.queryByTestId('scan-strip-undo')).toBeNull();
  });
});
