import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ScanStaff } from './staff-dialogs.tsx';

const add = vi.fn();
vi.mock('./sessions/add-device-dialog.tsx', () => ({
  AddDeviceDialog: (p: unknown) => {
    add(p);
    return <div>add device</div>;
  },
}));
vi.mock('./sessions/api.ts', () => ({
  useScanningSessions: () => ({
    isPending: false,
    data: {
      pages: [
        {
          items: [
            { id: 's1', name: 'Front', status: 'active' },
            { id: 's2', name: 'Old', status: 'ended' },
          ],
        },
      ],
    },
  }),
}));
vi.mock('@/web/lib/org-filter.tsx', () => ({ useOrgScope: () => ({ orgId: 'o1' }) }));

import { pairPhoneAction, StaffPairPhone } from './staff-pair-phone.tsx';

const mia = { id: 'p1', name: 'Mia', disabledAt: null } as unknown as ScanStaff;

describe('Pair a phone', () => {
  it('is offered for active people only', () => {
    expect(pairPhoneAction(mia, () => {}).map((a) => a.label)).toEqual(['Pair a phone']);
    expect(pairPhoneAction({ ...mia, disabledAt: 1 }, () => {})).toEqual([]);
  });
  it('opens a Personal Handheld for the person in an active session', async () => {
    const user = userEvent.setup();
    render(<StaffPairPhone staff={mia} onClose={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const props = add.mock.calls[0]?.[0];
    expect(props.session.id).toBe('s1');
    expect(props.initial).toMatchObject({
      layout: 'phone',
      ownership: 'personal',
      personalStaffId: 'p1',
    });
  });
});
