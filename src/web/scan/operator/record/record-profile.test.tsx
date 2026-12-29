import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import type { ProfilePreflight } from '../../../../shared/contracts/scan-profile-checks.ts';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { fixtureCard, fixtureOutcome } from '../../machine/fixture-data.test-support.ts';
import { type RecordContext, RecordPass } from './record.tsx';

const state = vi.hoisted(() => ({ outcome: null as unknown }));
vi.mock('./use-resolved.ts', () => ({
  useResolved: () => ({ outcome: state.outcome, failed: false, retry: vi.fn() }),
  useAbandon: () => {},
}));
vi.mock('./profile-desk.tsx', () => ({
  ProfileDesk: ({
    onFinish,
  }: {
    onFinish: (v: { step: 'continue'; continuation: string }) => void;
  }) => (
    <button type="button" onClick={() => onFinish({ step: 'continue', continuation: 'skip' })}>
      Finish desk
    </button>
  ),
}));
const passId = '01900000-0000-7000-8000-000000000001';
function fixture(step: 'desk' | 'wait' | 'none', online = true, parties = false) {
  const card = fixtureCard({
    passId,
    actions: [
      {
        ...fixtureCard().actions[0],
        id: 'check_in',
        label: 'Check in',
        kind: 'check_in',
        available: true,
        lock: null,
      } as never,
    ],
  });
  state.outcome = fixtureOutcome('ready', 'choose', { card });
  const base = sessionFixture();
  const session = {
    ...base,
    staff: { id: 'staff', name: 'Staff', role: 'desk' },
    scanner: { ...base.scanner, mode: 'test' },
    ...(parties
      ? {
          event: { id: 'event', unitAdmission: true },
          workspace: { session: { id: 'session', status: 'active', window: { open: true } } },
        }
      : {}),
  } as ScanSession;
  const profilePreflight = vi.fn(async (_input: ProfilePreflight) =>
    step === 'desk'
      ? { step: 'desk' }
      : step === 'none'
        ? { step: 'none' }
        : { step: 'wait', attemptId: 'attempt' },
  );
  const checkIn = vi.fn();
  const ctx: RecordContext = {
    api: { profilePreflight } as unknown as ScanApi,
    runtime: {
      checkIn,
      emit: vi.fn(),
      store: { getSnapshot: () => ({ state: { online } }) },
    } as never,
    session,
    timeZone: 'UTC',
    clock: Date.now(),
    keys: { current: null },
    machine: vi.fn(),
    undo: null,
    release: vi.fn(),
    type: vi.fn(),
    buddy: null,
    showPass: vi.fn(),
    lookUp: vi.fn(),
  };
  const view = render(
    <StrictMode>
      <RecordPass ctx={ctx} record={{ kind: 'pass', passId, from: 'search' }} />
    </StrictMode>,
  );
  return { ctx, card, profilePreflight, checkIn, ...view };
}
it('passes the same selected record and operation from private desk to check in', async () => {
  const { card, profilePreflight, checkIn } = fixture('desk');
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Finish desk' }));
  const preflight = profilePreflight.mock.calls[0]?.[0];
  expect(preflight).toMatchObject({ input: { method: 'manual', passId }, actionId: 'check_in' });
  expect(checkIn).toHaveBeenCalledWith(card, 'check_in', { preflight, continuation: 'skip' });
});
it('offers individual guest movements on the selected member only outside a private review', async () => {
  const { profilePreflight } = fixture('desk', true, true);
  expect(screen.getByRole('button', { name: 'Included guests' })).toBeInTheDocument();
  expect(profilePreflight).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  await screen.findByRole('button', { name: 'Finish desk' });
  expect(screen.queryByRole('button', { name: 'Included guests' })).not.toBeInTheDocument();
});

it('does not open a viewer or act on a manual-only wait', async () => {
  const { checkIn } = fixture('wait');
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  await screen.findByText('Present the card to review.');
  await waitFor(() => expect(checkIn).not.toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Finish desk' })).not.toBeInTheDocument();
});

it('keeps ordinary selected-record check in on its existing path', async () => {
  const { card, checkIn } = fixture('none');
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  await waitFor(() => expect(checkIn).toHaveBeenCalledWith(card, 'check_in'));
});

it('preserves the existing offline path without preflight', () => {
  const { card, checkIn, profilePreflight } = fixture('desk', false);
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  expect(profilePreflight).not.toHaveBeenCalled();
  expect(checkIn).toHaveBeenCalledWith(card, 'check_in');
});

it('clears the previous private desk when another record is selected', async () => {
  const { ctx, rerender } = fixture('desk');
  fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
  await screen.findByRole('button', { name: 'Finish desk' });
  const next = '01900000-0000-7000-8000-000000000002';
  state.outcome = fixtureOutcome('ready', 'choose', { card: fixtureCard({ passId: next }) });
  rerender(
    <StrictMode>
      <RecordPass ctx={ctx} record={{ kind: 'pass', passId: next, from: 'search' }} />
    </StrictMode>,
  );
  expect(screen.queryByRole('button', { name: 'Finish desk' })).not.toBeInTheDocument();
});
