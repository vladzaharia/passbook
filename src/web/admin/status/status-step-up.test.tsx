import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';

afterEach(dismissStepUp);

it('names the test alert and sends it once from the step-up dialog', async () => {
  let posts = 0;
  await renderApp('/admin/status', {
    session: 'admin',
    handlers: {
      '/api/v1/status': () =>
        json({
          overall: 'verified',
          build: { id: 'abc', tag: 'v1', timestamp: null },
          components: [],
        }),
      '/api/v1/status/workflows': () => json({ items: [], nextCursor: null }),
      '/api/v1/platform/alerts/test': () => {
        posts += 1;
        return posts === 1 ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.') : json({ ok: true });
      },
    },
  });
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Send test alert' }));
  await waitFor(() => expect(stepUpState().phase).toBe('asked'));
  expect(stepUpState().label).toBe(STEP_UP_ACTIONS.testAlert.label);
  expect(stepUpState().retry?.label).toBe(STEP_UP_ACTIONS.testAlert.retry);
  expect(screen.queryByText('Could not send test alert')).toBeNull();
  setStepUpPhase('confirmed');
  await runStepUpRetry();
  expect(await screen.findByText('Test alert sent')).toBeInTheDocument();
  expect(posts).toBe(2);
});
