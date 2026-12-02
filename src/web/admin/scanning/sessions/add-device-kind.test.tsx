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
    expect(screen.queryByRole('radio', { name: 'Kiosk' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Kiosk' })).toBeInTheDocument();
  });
  it('moves the choice with the arrow keys', async () => {
    const user = userEvent.setup();
    onKiosk.mockClear();
    render(<Harness />);
    screen.getByRole('radio', { name: 'Staff device' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Screen' })).toHaveFocus();
    expect(onKiosk).not.toHaveBeenCalled();
  });
  it('opens the kiosk wizard on click without choosing it', async () => {
    const user = userEvent.setup();
    onKiosk.mockClear();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Kiosk' }));
    expect(onKiosk).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
  });
});
