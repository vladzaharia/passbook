import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PairScan } from './pair-scan.tsx';

const cam = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  emit: null as null | ((read: { code: string }) => void),
  status: null as null | ((s: string) => void),
}));

vi.mock('../camera/controller.ts', () => ({
  createCamera: (_video: unknown, _formats: unknown, emit: never, status: never) => {
    cam.emit = emit;
    cam.status = status;
    return { start: cam.start, stop: cam.stop };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const hide = (state: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('PairScan', () => {
  it('starts the camera, focuses the type-code button and stops on unmount', () => {
    const { unmount } = render(<PairScan onCode={vi.fn()} onCancel={vi.fn()} />);
    expect(cam.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Type code' })).toHaveFocus();
    unmount();
    expect(cam.stop).toHaveBeenCalled();
    cam.stop.mockClear();
    hide('hidden');
    expect(cam.stop).not.toHaveBeenCalled();
  });

  it('notes a read that is not a pairing code, then takes a valid one once', () => {
    const onCode = vi.fn();
    render(<PairScan onCode={onCode} onCancel={vi.fn()} />);
    act(() => cam.emit?.({ code: 'https://example.com/menu' }));
    expect(screen.getByText('Not a pairing code.')).toBeInTheDocument();
    expect(onCode).not.toHaveBeenCalled();
    act(() => cam.emit?.({ code: 'https://x.test/scan#pair=abcde12345' }));
    expect(onCode).toHaveBeenCalledWith('ABCDE12345');
    act(() => cam.emit?.({ code: 'ABCDE12345' }));
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(cam.stop).toHaveBeenCalled();
  });

  it('says so when the camera is blocked, and Type code still works', () => {
    const onCancel = vi.fn();
    render(<PairScan onCode={vi.fn()} onCancel={onCancel} />);
    act(() => cam.status?.('blocked'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Type code' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('releases the camera while the page is hidden and restarts it when visible', () => {
    render(<PairScan onCode={vi.fn()} onCancel={vi.fn()} />);
    cam.stop.mockClear();
    hide('hidden');
    expect(cam.stop).toHaveBeenCalledTimes(1);
    hide('visible');
    expect(cam.start).toHaveBeenCalledTimes(2);
  });
});
