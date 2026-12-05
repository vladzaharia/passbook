import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DeviceTile } from './add-device-draft.ts';
import { KindStep } from './add-device-kind.tsx';

const onKiosk = vi.fn();
function Harness({ limit }: { limit?: { used: number; limit: number } }) {
  const [tile, setTile] = useState<DeviceTile>('phone');
  return <KindStep value={tile} onChange={setTile} onKiosk={onKiosk} limit={limit} />;
}

describe('KindStep', () => {
  it('is two groups of tiles with one checked', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Staff device' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Screen' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Handheld/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Console/ })).not.toBeChecked();
    expect(screen.queryByRole('radio', { name: /^Kiosk/ })).toBeNull();
  });
  it('picks a tile on click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('radio', { name: /^Monitor/ }));
    expect(screen.getByRole('radio', { name: /^Monitor/ })).toBeChecked();
    expect(onKiosk).not.toHaveBeenCalled();
  });
  it('opens the kiosk wizard on click without choosing a tile', async () => {
    const user = userEvent.setup();
    onKiosk.mockClear();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: /^Kiosk/ }));
    expect(onKiosk).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { name: /^Handheld/ })).toBeChecked();
  });
  it('shows how many devices the plan allows', () => {
    render(<Harness limit={{ used: 4, limit: 10 }} />);
    expect(screen.getByText(/4 of 10 devices/)).toBeInTheDocument();
  });
  it('labels the kiosk button as a guest device', () => {
    render(<Harness />);
    expect(screen.getByText('Guest device')).toBeInTheDocument();
  });
  it('shows a gated tile with its plan and does not pick it', async () => {
    const user = userEvent.setup();
    const gate = {
      plan: { id: 'season-pass', name: 'Season Pass' },
      href: '/plan',
      canManage: false,
    };
    render(
      <KindStep value="phone" onChange={vi.fn()} onKiosk={onKiosk} gates={{ operator: gate }} />,
    );
    const tile = screen.getByRole('radio', { name: /^Console/ });
    expect(tile).toHaveAttribute('aria-disabled', 'true');
    await user.click(tile);
    expect(screen.getByRole('radio', { name: /^Handheld/ })).toBeChecked();
  });
  it('commits a tile on double click', async () => {
    const user = userEvent.setup();
    const commit = vi.fn();
    render(<KindStep value="phone" onChange={vi.fn()} onKiosk={onKiosk} onCommit={commit} />);
    await user.dblClick(screen.getByRole('radio', { name: /^Monitor/ }));
    expect(commit).toHaveBeenCalled();
  });
});
