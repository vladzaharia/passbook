import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanState } from '../machine/types.ts';
import { takeApprover } from '../practice-ui/approver.ts';
import { type deskOf, useApprovedBy } from './desk.ts';

const LOOP = { s: 'ready' } as unknown as ScanState['loop'];
const desk = (onApprove = vi.fn()) =>
  ({ managers: [{ id: 'm1', name: 'Maya Ruiz' }], onApprove }) as unknown as ReturnType<
    typeof deskOf
  >;

afterEach(() => {
  takeApprover();
});

describe('useApprovedBy and practice', () => {
  it('a Live session notes no approver for practice', () => {
    const onApprove = vi.fn();
    const { result } = renderHook(() => useApprovedBy(LOOP, desk(onApprove), false));
    act(() => result.current.desk.onApprove('m1', '1234'));
    expect(onApprove).toHaveBeenCalledWith('m1', '1234');
    expect(takeApprover()).toBeNull();
  });
  it('a Test session notes who approved', () => {
    const { result } = renderHook(() => useApprovedBy(LOOP, desk(), true));
    act(() => result.current.desk.onApprove('m1', '1234'));
    expect(takeApprover()).toEqual({ by: 'm1' });
  });
});
