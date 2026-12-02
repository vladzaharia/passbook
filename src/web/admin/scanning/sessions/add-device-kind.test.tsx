import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DeviceKind } from './add-device-draft.ts';
import { KindTiles } from './add-device-kind.tsx';

const onKiosk = vi.fn();
function Harness() {
  const [kind, setKind] = useState<DeviceKind>('staff');
  return <KindTiles value={kind} onChange={setKind} onKiosk={onKiosk} />;
}

describe('KindTiles', () => {
  it('is a radio group with one checked tile', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Screen' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Kiosk' })).not.toHaveAttribute('aria-disabled');
  });
  it('moves the choice with the arrow keys and only focuses Kiosk', async () => {
    const user = userEvent.setup();
    onKiosk.mockClear();
    render(<Harness />);
    screen.getByRole('radio', { name: 'Staff device' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeChecked();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Kiosk' })).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeChecked();
    expect(onKiosk).not.toHaveBeenCalled();
  });
  it('opens the kiosk wizard on click without choosing it', async () => {
    const user = userEvent.setup();
    onKiosk.mockClear();
    render(<Harness />);
    await user.click(screen.getByRole('radio', { name: 'Kiosk' }));
    expect(onKiosk).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
  });
});
