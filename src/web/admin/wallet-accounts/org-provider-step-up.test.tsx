import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, membershipFixture, problem } from '@/web/lib/test-utils.tsx';
import { credential, enrolment, renderOrgAccounts } from './wallet-accounts-test-fixtures.ts';

beforeEach(() => {
  resetModeForTests();
  setMode('test');
});
afterEach(() => {
  dismissStepUp();
  resetModeForTests();
});

it('names the account save and repeats it once from the step-up dialog', async () => {
  let puts = 0;
  await renderOrgAccounts({
    memberships: [
      membershipFixture('o1', {
        orgName: 'North',
        capabilities: ['org:read', 'integrations:read', 'integrations:manage'],
      }),
    ],
    handlers: {
      '/api/v1/wallet-identities': () => json({ items: [], nextCursor: null }),
      '/api/v1/orgs/o1/wallet-enrolments': () =>
        json({ items: [enrolment({ source: 'platform' })], nextCursor: null }),
      '/api/v1/orgs/o1/wallet-credentials': () => json({ items: [credential()], nextCursor: null }),
      '/api/v1/orgs/o1/wallet-enrolments/google': () => {
        puts += 1;
        return puts === 1
          ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.')
          : json(enrolment({ source: 'org' }));
      },
    },
  });
  await userEvent.setup().click(await screen.findByRole('radio', { name: 'Own account' }));
  await waitFor(() => expect(stepUpState().phase).toBe('asked'));
  expect(stepUpState().label).toBe(STEP_UP_ACTIONS.saveAccount.label);
  expect(stepUpState().retry?.label).toBe(STEP_UP_ACTIONS.saveAccount.retry);
  setStepUpPhase('confirmed');
  await runStepUpRetry();
  await waitFor(() => expect(puts).toBe(2));
});
