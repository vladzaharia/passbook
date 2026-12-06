import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffAccess } from '../../../shared/contracts/scan-staff-access.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { ApiError } from '../../lib/errors.ts';
import { json, problem, sessionFixture, stubFetch } from '../../lib/test-utils.tsx';
import { StaffScopeSheet, StaffStart } from './staff-scope.tsx';

const O1 = '01900000-0000-7000-8000-0000000000a1';
const O2 = '01900000-0000-7000-8000-0000000000a2';
const S1 = '01900000-0000-7000-8000-0000000000b1';
const S2 = '01900000-0000-7000-8000-0000000000b2';
const S3 = '01900000-0000-7000-8000-0000000000b3';
const ST = '01900000-0000-7000-8000-0000000000c1';

const ev = (id: string, name: string, mode: 'live' | 'test' = 'live') => ({
  id,
  name,
  mode,
  timeZone: 'UTC',
});
const org = (orgId: string, orgName: string, sessions: ReturnType<typeof ev>[]) => ({
  orgId,
  orgName,
  staffId: ST,
  sessions,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(
  access: StaffAccess | Response,
  { join = () => json({}), autoStart = true, autoDone = false } = {},
) {
  const joins: string[] = [];
  const fetch = stubFetch({
    '/api/v1/scan/me/access': () => (access instanceof Response ? access : json(access)),
    '/api/v1/session': () => json(sessionFixture('user')),
  });
  const joinStaff = vi.fn(async (id: string) => {
    joins.push(id);
    join();
  });
  const onCancel = vi.fn();
  const onUnavailable = vi.fn();
  const autoStarted = createRef<boolean>() as { current: boolean };
  autoStarted.current = autoDone;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <CoreProviders queryClient={client}>
      <StaffStart
        userId="u1"
        join={joinStaff}
        autoStart={autoStart}
        autoStarted={autoStarted}
        onCancel={onCancel}
        onUnavailable={onUnavailable}
      />
    </CoreProviders>,
  );
  return { fetch, joins, joinStaff, onCancel, onUnavailable };
}

describe('StaffStart', () => {
  it('shows an empty state with no events, and a way to the pairing code', async () => {
    const s = setup({ orgs: [] });
    expect(await screen.findByText(/No scanning access/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use pairing code' }));
    expect(s.onCancel).toHaveBeenCalled();
    expect(s.joins).toEqual([]);
  });

  it('says no open events for a linked organization with none', async () => {
    setup({ orgs: [org(O1, 'Henry', [])] });
    expect(await screen.findByText('No open events. Ask a manager to start one.')).toBeVisible();
  });

  it('does not start by itself when a manager opened the sheet', async () => {
    const s = setup({ orgs: [org(O1, 'Henry', [ev(S1, 'Front door')])] }, { autoStart: false });
    expect(await screen.findByRole('button', { name: 'Start' })).toBeEnabled();
    expect(s.joins).toEqual([]);
  });

  it('does not rejoin once the page has started and the person signed out', async () => {
    const s = setup({ orgs: [org(O1, 'Henry', [ev(S1, 'Front door')])] }, { autoDone: true });
    expect(await screen.findByRole('button', { name: 'Start' })).toBeEnabled();
    expect(s.joins).toEqual([]);
  });

  it('shows the mapped refusal and a Polaris ID link when the join needs it', async () => {
    const s = setup({ orgs: [org(O1, 'Henry', [ev(S1, 'A'), ev(S2, 'B')])] }, { autoStart: false });
    s.joinStaff.mockRejectedValueOnce(
      new ApiError({ status: 403, code: 'STAFF_SIGN_IN_OIDC', detail: 'x' }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('combobox', { name: /Event/ }));
    await user.click(screen.getByRole('option', { name: 'A' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Sign in with Polaris ID to scan.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign in with Polaris ID' })).toBeVisible();
  });

  it('starts at once with one organization and one event', async () => {
    const s = setup({ orgs: [org(O1, 'Henry', [ev(S1, 'Front door')])] });
    await waitFor(() => expect(s.joins).toEqual([S1]));
    expect(s.joinStaff).toHaveBeenCalledTimes(1);
  });

  it('does not start by itself when linked to two organizations and only one has an event', async () => {
    const s = setup({
      orgs: [org(O1, 'Henry', [ev(S1, 'Front door')]), org(O2, 'Rain City', [])],
    });
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument();
    expect(s.joins).toEqual([]);
  });

  it('shows the sheet for several events and joins the chosen one', async () => {
    const user = userEvent.setup();
    const s = setup({
      orgs: [org(O1, 'Henry', [ev(S1, 'Front door'), ev(S2, 'Rear door', 'test')])],
    });
    await user.click(await screen.findByRole('combobox', { name: /Event/ }));
    expect(screen.getByRole('option', { name: /Rear door/ })).toHaveTextContent('Test');
    expect(screen.getByRole('option', { name: /Front door/ })).not.toHaveTextContent('Test');
    await user.click(screen.getByRole('option', { name: /Rear door/ }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(s.joins).toEqual([S2]));
    expect(screen.queryByRole('combobox', { name: /Organization/ })).toBeNull();
  });

  it('asks for the organization first when there are several', async () => {
    const user = userEvent.setup();
    const s = setup({
      orgs: [org(O1, 'Henry', [ev(S1, 'Front door')]), org(O2, 'Rain City', [ev(S3, 'Gym')])],
    });
    expect(await screen.findByRole('button', { name: 'Start' })).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: /Organization/ }));
    await user.click(screen.getByRole('option', { name: 'Rain City' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(s.joins).toEqual([S3]));
  });

  it('hands over to the pairing screen for a non-Polaris sign-in', async () => {
    const s = setup(problem(403, 'IDP_SIGN_IN_REQUIRED', 'Polaris ID needed.'));
    await waitFor(() => expect(s.onUnavailable).toHaveBeenCalled());
  });
});

describe('StaffScopeSheet errors', () => {
  it('keeps the sheet and shows the refusal', () => {
    render(
      <StaffScopeSheet
        orgs={[org(O1, 'Henry', [ev(S1, 'A'), ev(S2, 'B')])]}
        busy={false}
        error="This event is paused. Try again when it resumes."
        onJoin={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/paused/)).toBeInTheDocument();
  });
});
