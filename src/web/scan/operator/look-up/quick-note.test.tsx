import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import { ApiError } from '../../../lib/errors.ts';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { QuickNote } from './quick-note.tsx';

installDomShims();

function mount(over: { online?: boolean; addNote?: ReturnType<typeof vi.fn> } = {}) {
  const addNote = over.addNote ?? vi.fn().mockResolvedValue({});
  const add = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(
    <QuickNote
      passId="p1"
      suggestions={['Left a bag']}
      online={over.online ?? true}
      api={{ addNote } as never}
      runtime={{ notes: { add } } as never}
      onClose={onClose}
    />,
  );
  const type = (text: string) =>
    fireEvent.change(screen.getByLabelText(LOOK_COPY.note.label), { target: { value: text } });
  const save = () => screen.getByRole('button', { name: LOOK_COPY.note.save });
  return { addNote, add, onClose, type, save };
}

describe('the quick note', () => {
  it('Save is disabled, with the reason beside it, until there is text', () => {
    const { type, save } = mount();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(LOOK_COPY.note.needText)).toBeTruthy();
    expect(save().getAttribute('aria-describedby')).toBeTruthy();
    type('  ');
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    type('Left a bag');
    expect((save() as HTMLButtonElement).disabled).toBe(false);
  });

  it('online sends the note now', async () => {
    const { addNote, add, onClose, type, save } = mount();
    type('Left a bag');
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(addNote).toHaveBeenCalledWith('p1', expect.objectContaining({ body: 'Left a bag' }));
    expect(add).not.toHaveBeenCalled();
  });

  it('offline keeps the note on the device and never calls the server', async () => {
    const { addNote, add, onClose, type, save } = mount({ online: false });
    type('Left a bag');
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith({ passId: 'p1' }, 'Left a bag');
    expect(addNote).not.toHaveBeenCalled();
  });

  it('a lost connection online falls back to the queue', async () => {
    const addNote = vi.fn().mockRejectedValue(new TypeError('network'));
    const { add, onClose, type, save } = mount({ addNote });
    type('Left a bag');
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(add).toHaveBeenCalledOnce();
  });

  it('a refusal from the server is shown and not queued', async () => {
    const addNote = vi.fn().mockRejectedValue(new ApiError({ status: 422, code: 'NOTE_CAP' }));
    const { add, onClose, type, save } = mount({ addNote });
    type('Left a bag');
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(LOOK_COPY.note.failed)).toBeTruthy();
    expect(add).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
