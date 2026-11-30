import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { DeviceCard } from './device-card.tsx';
import { managedSession } from './test-fixtures.ts';

const base = managedSession.devices[0] as ScanningDevice;
const show = (d: Partial<ScanningDevice>, ownerName?: string) =>
  render(
    <DeviceCard
      device={{ ...base, ...d }}
      canManage
      ownerName={ownerName}
      onConfigure={() => {}}
    />,
  );

describe('DeviceCard kind and owner', () => {
  it('shows Staff device and Shared', () => {
    show({ ownership: 'shared' });
    expect(screen.getByText('Staff device')).toBeInTheDocument();
    expect(screen.getByText('Shared')).toBeInTheDocument();
  });
  it('shows Personal with the person', () => {
    show({ ownership: 'personal', personalStaffId: 's1' }, 'Mia');
    expect(screen.getByText('Personal · Mia')).toBeInTheDocument();
  });
  it('shows no owner on a screen', () => {
    show({ deviceRole: 'customer' });
    expect(screen.getByText('Customer screen')).toBeInTheDocument();
    expect(screen.queryByText('Shared')).toBeNull();
  });
});
