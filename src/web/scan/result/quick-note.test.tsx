import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ApiError } from '../../lib/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { QuickNote } from './quick-note.tsx';
import { useQuickNote } from './use-quick-note.ts';

describe('the quick note sheet', () => {
  const open = (onSave = vi.fn(async () => true), onClose = vi.fn()) => {
    render(
      <QuickNote
        who="Mara Quinn"
        suggestions={['Late', 'Waiver']}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    return { onSave, onClose };
  };
  it('caps the text at 280 and starts empty with Save hidden by state', () => {
    open();
    const field = screen.getByLabelText('Note') as HTMLInputElement;
    expect(field.maxLength).toBe(280);
    expect((screen.getByTestId('scan-note-save') as HTMLButtonElement).disabled).toBe(true);
  });
  it('a chip adds its words and Save sends the trimmed note', async () => {
    const { onSave, onClose } = open();
    fireEvent.click(screen.getByText('Late'));
    fireEvent.click(screen.getByText('Waiver'));
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('Late Waiver');
    fireEvent.click(screen.getByTestId('scan-note-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('Late Waiver'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it('stays open when the note was refused', async () => {
    const { onSave, onClose } = open(vi.fn(async () => false));
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('scan-note-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('saving a note', () => {
  const rig = (online: boolean, addNote: ScanApi['addNote']) => {
    const add = vi.fn(async () => 'key');
    const api = { addNote } as unknown as ScanApi;
    const runtime = { notes: { add } } as unknown as ScanRuntime;
    return { add, ...renderHook(() => useQuickNote(api, runtime, online)) };
  };
  it('goes straight up online', async () => {
    const addNote = vi.fn(async () => ({}) as never);
    const { add, result } = rig(true, addNote);
    let ok = false;
    await act(async () => {
      ok = await result.current.save({ passId: 'p1' }, 'r1', 'Hello');
    });
    expect(ok).toBe(true);
    expect(addNote).toHaveBeenCalledWith('p1', expect.objectContaining({ body: 'Hello' }));
    expect(add).not.toHaveBeenCalled();
    expect(result.current.local.notes[0]?.offline).toBe(false);
  });
  it('is queued with no connection', async () => {
    const addNote = vi.fn();
    const { add, result } = rig(false, addNote);
    await act(async () => {
      await result.current.save({ passId: 'p1' }, 'r1', 'Hello');
    });
    expect(addNote).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledWith({ passId: 'p1' }, 'Hello');
    expect(result.current.local.notes[0]?.offline).toBe(true);
  });
  it('is queued when the request did not finish', async () => {
    const { add, result } = rig(
      true,
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    await act(async () => {
      await result.current.save({ passId: 'p1' }, 'r1', 'Hello');
    });
    expect(add).toHaveBeenCalled();
  });
  it('is not queued when the server turned it away', async () => {
    const refused = new ApiError({ status: 422, code: 'NOTE_TARGET', title: 'no' });
    const { add, result } = rig(
      true,
      vi.fn(async () => Promise.reject(refused)),
    );
    let ok = true;
    await act(async () => {
      ok = await result.current.save({ passId: 'p1' }, 'r1', 'Hello');
    });
    expect(ok).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
});
