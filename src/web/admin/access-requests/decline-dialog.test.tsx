import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DeclineDialog } from './decline-dialog.tsx';

describe('DeclineDialog', () => {
  it('declines without email by default', async () => {
    const onConfirm = vi.fn(async () => {});
    render(<DeclineDialog open onOpenChange={() => {}} name="Maya" onConfirm={onConfirm} />);
    const ui = userEvent.setup();
    expect(screen.getByRole('switch', { name: 'Email them' })).not.toBeChecked();
    await ui.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(false));
  });

  it('sends the email flag when switched on', async () => {
    const onConfirm = vi.fn(async () => {});
    render(<DeclineDialog open onOpenChange={() => {}} name="Maya" onConfirm={onConfirm} />);
    const ui = userEvent.setup();
    await ui.click(screen.getByRole('switch', { name: 'Email them' }));
    await ui.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(true));
  });
});
