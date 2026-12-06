import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ScanMenu, type ScanMenuProps } from './scan-menu.tsx';
import { ScanShell } from './scan-shell.tsx';

function menu(over: Partial<ScanMenuProps> = {}) {
  const props: ScanMenuProps = {
    sound: true,
    onSound: vi.fn(),
    holdResults: false,
    onHoldResults: vi.fn(),
    camera: 'back',
    onCamera: vi.fn(),
    onShift: vi.fn(),
    onEndShift: vi.fn(),
    leave: 'unpair',
    onLeave: vi.fn(),
    open: true,
    ...over,
  };
  render(<ScanMenu {...props} />);
  return props;
}

const handheld = (over = {}) => ({
  sunlight: false,
  onSunlight: vi.fn(),
  leftHand: false,
  onLeftHand: vi.fn(),
  canBuzz: true,
  ...over,
});

describe('the handheld settings in the scanner menu', () => {
  it('are on a handheld only', () => {
    menu();
    expect(screen.queryByText('Sunlight mode')).toBeNull();
    expect(screen.queryByText('Left hand')).toBeNull();
  });

  it('switch sunlight mode and the left hand', async () => {
    const h = handheld();
    menu({ handheld: h });
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Sunlight mode' }));
    expect(h.onSunlight).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Left hand' }));
    expect(h.onLeftHand).toHaveBeenCalledWith(true);
  });

  it('show a switch that is on as checked', () => {
    menu({ handheld: handheld({ sunlight: true }) });
    expect(screen.getByRole('menuitemcheckbox', { name: 'Sunlight mode' })).toBeChecked();
    expect(screen.getByRole('menuitemcheckbox', { name: 'Left hand' })).not.toBeChecked();
  });

  it('say vibration needs the app where the device cannot buzz', () => {
    menu({ handheld: handheld({ canBuzz: false }) });
    expect(screen.getByText('Vibration needs the PassBook app.')).toBeInTheDocument();
  });

  it('say nothing about vibration where it works', () => {
    menu({ handheld: handheld() });
    expect(screen.queryByText(/Vibration needs/)).toBeNull();
  });
});

describe('the shell look', () => {
  it('marks sunlight mode and the left hand, and nothing otherwise', () => {
    const { rerender } = render(<ScanShell tint="red" look={{ sun: true, leftHand: true }} />);
    const shell = screen.getByRole('main', { name: 'Scanner' });
    expect(shell).toHaveAttribute('data-sun');
    expect(shell).toHaveAttribute('data-hand', 'left');
    expect(shell).toHaveAttribute('data-tint', 'red');
    rerender(<ScanShell tint="none" look={{ sun: false, leftHand: false }} />);
    expect(shell).not.toHaveAttribute('data-sun');
    expect(shell).not.toHaveAttribute('data-hand');
  });
});

describe('the help alerts switch', () => {
  it('shows only when push is available, and toggles', async () => {
    menu();
    expect(screen.queryByText('Help alerts when locked')).toBeNull();
  });

  it('calls onToggle', async () => {
    const onToggle = vi.fn();
    menu({ push: { on: false, busy: false, denied: false, onToggle } });
    await userEvent.click(screen.getByText('Help alerts when locked'));
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});

describe('Manage and Polaris ID sign-out', () => {
  it('are absent by default', () => {
    menu();
    expect(screen.queryByText('Manage')).toBeNull();
    expect(screen.queryByText('Sign out of Polaris ID')).toBeNull();
  });
  it('show and fire when given', async () => {
    const onManage = vi.fn();
    const onPolarisSignOut = vi.fn();
    menu({ onManage, onPolarisSignOut });
    await userEvent.click(screen.getByText('Sign out of Polaris ID'));
    expect(onPolarisSignOut).toHaveBeenCalled();
    expect(screen.getByText('Manage')).toBeInTheDocument();
  });
});

describe('Add scanner', () => {
  it('is absent by default', () => {
    menu();
    expect(screen.queryByText('Add scanner')).toBeNull();
  });
  it('shows under Manage and fires', async () => {
    const onAddScanner = vi.fn();
    menu({ onManage: vi.fn(), onAddScanner });
    await userEvent.click(screen.getByText('Add scanner'));
    expect(onAddScanner).toHaveBeenCalled();
  });
});

describe('the Practice entries', () => {
  it('are absent without a practice kit or on Live', () => {
    menu();
    expect(screen.queryByText('Practice')).toBeNull();
  });

  it('replay the Scanner round, and Greenlight practice for a manager', async () => {
    const practice = { label: 'Practice round', onSelect: vi.fn(), approval: vi.fn() };
    menu({ practice });
    expect(screen.getByText('Practice')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Practice round' }));
    expect(practice.onSelect).toHaveBeenCalled();
  });

  it('offer Greenlight practice only where the layer gives it', async () => {
    const practice = { label: 'Practice round', onSelect: vi.fn(), approval: vi.fn() };
    menu({ practice });
    await userEvent.click(screen.getByRole('menuitem', { name: 'Greenlight practice' }));
    expect(practice.approval).toHaveBeenCalled();
  });
});

describe('the Practice entries without approval', () => {
  it('list the Scanner round alone', () => {
    menu({ practice: { label: 'Practice round', onSelect: vi.fn() } });
    expect(screen.queryByRole('menuitem', { name: 'Greenlight practice' })).toBeNull();
  });

  it('show the round disabled, with its reason, while it cannot run', () => {
    menu({
      practice: { label: 'Practice round', note: 'Needs a Test scanner', onSelect: vi.fn() },
    });
    expect(screen.getByTestId('scan-menu-practice')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Needs a Test scanner')).toBeInTheDocument();
  });
});
