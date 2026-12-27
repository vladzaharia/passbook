import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { GuestVisits } from './guest-visits.tsx';

const base = sessionFixture();
const session = {
  ...base,
  scanner: { ...base.scanner, mode: 'test' },
  event: { id: 'event', unitAdmission: true },
  workspace: { session: { id: 'session', status: 'active', window: { open: true } } },
  staff: { id: 'staff', name: 'Desk', role: 'desk' },
} as ScanSession;
const guests = [
  { unitId: 'one', visitId: 'visit-a', number: 1, inside: true, canReturn: false },
  { unitId: 'two', visitId: 'visit-b', number: 2, inside: true, canReturn: false },
];
const button = (name: string) => screen.getByRole('button', { name });

it('confirms just the selected guest and reloads the latest visit before allowing a return', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(guests)
    .mockResolvedValueOnce({ receiptId: 'exit', replay: false })
    .mockResolvedValueOnce([guests[0], { ...guests[1], inside: false, canReturn: true }])
    .mockResolvedValueOnce({ receiptId: 'return', replay: false })
    .mockResolvedValueOnce([guests[0], { ...guests[1], visitId: 'visit-c' }]);
  render(<GuestVisits api={{ request } as unknown as ScanApi} session={session} passId="member" />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(button('Included guests'));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark guest 2 out' }));
  expect(request).toHaveBeenCalledTimes(1);
  const dialog = screen.getByRole('alertdialog', { name: 'Guest 2 has left?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark out' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Readmit guest 2' }));
  expect(request.mock.calls[1]?.[3]).toMatchObject({
    unitId: 'two',
    visitId: 'visit-b',
    confirmed: true,
    direction: 'out',
  });
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Readmit' }));
  await screen.findByRole('button', { name: 'Mark guest 2 out' });
  expect(request.mock.calls[3]?.[3]).toMatchObject({
    unitId: 'two',
    visitId: 'visit-b',
    confirmed: true,
    direction: 'in',
  });
  fireEvent.click(button('Mark guest 2 out'));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
  expect(request).toHaveBeenCalledTimes(5);
});

it('never shows a blocked return or retains a late response across a pass change', async () => {
  let resolve: (rows: typeof guests) => void = () => undefined;
  const request = vi
    .fn()
    .mockResolvedValueOnce([{ ...guests[0], inside: false }])
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
  const api = { request } as unknown as ScanApi;
  const { rerender } = render(<GuestVisits api={api} session={session} passId="member" />);
  fireEvent.click(button('Included guests'));
  expect(await screen.findByRole('button', { name: 'Readmit guest 1' })).toBeDisabled();
  fireEvent.click(button('Refresh'));
  rerender(<GuestVisits api={api} session={session} passId="other" />);
  await act(async () => resolve(guests));
  expect(request.mock.calls[1]?.[4].signal.aborted).toBe(true);
  expect(screen.queryByText(/Guest 1/)).toBeNull();
  expect(button('Included guests')).toBeEnabled();
});

it('closes the current confirmation on device departure and hides unsupported sessions', async () => {
  const request = vi.fn().mockResolvedValue(guests);
  const api = { request } as unknown as ScanApi;
  const view = (value: ScanSession) => <GuestVisits api={api} session={value} passId="member" />;
  const { rerender } = render(view(session));
  fireEvent.click(button('Included guests'));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark guest 1 out' }));
  act(() => window.dispatchEvent(new Event('pagehide')));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  for (const change of [
    { scanner: { ...session.scanner, mode: 'live' } },
    { staff: { ...session.staff, role: 'door' } },
    { staff: null },
    { event: null },
    { workspace: null },
  ]) {
    rerender(view({ ...session, ...change } as ScanSession));
    expect(screen.queryByRole('button', { name: 'Included guests' })).toBeNull();
  }
});
