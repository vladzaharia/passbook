import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { DeviceKind } from './add-device-draft.ts';
import { KindTiles } from './add-device-kind.tsx';

function Harness() {
  const [kind, setKind] = useState<DeviceKind>('staff');
  return <KindTiles value={kind} onChange={setKind} />;
}

describe('KindTiles', () => {
  it('is a radio group with one checked tile and a focusable, unavailable Kiosk', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Screen' })).not.toBeChecked();
    const kiosk = screen.getByRole('radio', { name: 'Kiosk, not available yet' });
    expect(kiosk).toHaveAttribute('aria-disabled', 'true');
    expect(kiosk).not.toBeDisabled();
  });
  it('moves the choice with the arrow keys and skips Kiosk', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    screen.getByRole('radio', { name: 'Staff device' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Screen' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Screen' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
  });
  it('does not choose Kiosk on click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('radio', { name: /^Kiosk/ }));
    expect(screen.getByRole('radio', { name: 'Staff device' })).toBeChecked();
  });
});
