import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REHEARSAL_COPY } from '../../../shared/copy/rehearsal.ts';
import { ApiError } from '../../lib/errors.ts';
import { resetModeForTests, setMode } from '../../lib/mode.ts';
import { toast } from '../toaster.tsx';
import { noteRefusedOutsideTest, useStopTestOnlyLesson } from './test-only-stop.ts';

afterEach(() => {
  resetModeForTests();
  vi.restoreAllMocks();
});

const refusal = new ApiError({ status: 409, code: 'PRACTICE_TEST_ONLY' });

describe('stopping a Test-only lesson', () => {
  it('stops when the mode leaves Test', () => {
    const info = vi.spyOn(toast, 'info').mockImplementation(() => undefined as never);
    const stop = vi.fn();
    act(() => setMode('test'));
    renderHook(() => useStopTestOnlyLesson('invite-a-member', stop));
    expect(stop).not.toHaveBeenCalled();
    act(() => setMode('live'));
    expect(stop).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith(REHEARSAL_COPY.testOnlyStopped);
  });

  it('stops on a refused progress write, and ignores other errors', () => {
    vi.spyOn(toast, 'info').mockImplementation(() => undefined as never);
    const stop = vi.fn();
    renderHook(() => useStopTestOnlyLesson('invite-a-member', stop));
    expect(noteRefusedOutsideTest(new Error('x'))).toBe(false);
    expect(noteRefusedOutsideTest(new ApiError({ status: 409, code: 'OTHER' }))).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(noteRefusedOutsideTest(refusal)).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('leaves a lesson that is not Test-only alone', () => {
    const stop = vi.fn();
    act(() => setMode('test'));
    renderHook(() => useStopTestOnlyLesson('some-other-lesson', stop));
    act(() => setMode('live'));
    expect(noteRefusedOutsideTest(refusal)).toBe(true);
    expect(stop).not.toHaveBeenCalled();
  });
});
