import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '@/web/lib/test-utils.tsx';

const budget = (over: Record<string, unknown> = {}) => ({
  month: '2026-11',
  spentUsd: 131.4,
  budgetUsd: 190,
  thresholds: [50],
  killed: false,
  paused: false,
  topOrgs: [],
  daily: [],
  forecastUsd: 190,
  runs: 0,
  credits: 0,
  turnedOff: null,
  ...over,
});

const setting = (key: string, value: unknown) => ({
  scope: 'platform',
  key,
  value,
  source: 'default',
  default: value,
  updatedAt: null,
  updatedBy: null,
});

function setup(b: Record<string, unknown>, onPut?: (body: unknown) => void) {
  return renderApp('/admin/platform/assistant', {
    session: 'admin',
    handlers: {
      '/api/v1/platform/assistant/budget': () => json(b),
      '/api/v1/settings': (_url, init) => {
        if (init?.method === 'PUT') onPut?.(JSON.parse(String(init.body)));
        return json({
          configRevision: 1,
          oidc: { issuer: 'https://id.example' },
          items: [setting('ai.enabled', !b.killed), setting('ai.monthlyBudgetUsd', 190)],
        });
      },
    },
  });
}

describe('assistant budget page', () => {
  it('shows spend against the cap and the alert thresholds', async () => {
    await setup(budget());
    expect(await screen.findByText('$131.40')).toBeInTheDocument();
    expect(screen.getByText('of $190.00')).toBeInTheDocument();
    expect(screen.getByText('Spend in November')).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '$131.40 of $190.00');
    expect(screen.getByText('Pause the assistant')).toBeInTheDocument();
    expect(screen.getByText('Reached')).toBeInTheDocument();
    expect(screen.getByText('Assistant is on')).toBeInTheDocument();
  });

  it('shows the paused callout with the reset date', async () => {
    await setup(budget({ spentUsd: 190, paused: true, thresholds: [50, 80, 100] }));
    expect(
      await screen.findByText('Assistant is paused until Tue, Dec 1, 2026.'),
    ).toBeInTheDocument();
  });

  it('shows the off state with Turn on, which sends ai.enabled true', async () => {
    let body: unknown;
    await setup(budget({ killed: true }), (b) => {
      body = b;
    });
    expect(await screen.findByText('Assistant is off', { selector: 'div,b' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(body).toMatchObject({ scope: 'platform', values: { 'ai.enabled': true } }),
    );
  });

  it('turns off only after typing the word', async () => {
    let body: unknown;
    await setup(budget(), (b) => {
      body = b;
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Turn off' }));
    const confirm = screen.getAllByRole('button', { name: 'Turn off' }).at(-1);
    expect(confirm).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'assistant');
    await user.click(screen.getAllByRole('button', { name: 'Turn off' }).at(-1) as HTMLElement);
    await waitFor(() =>
      expect(body).toMatchObject({ scope: 'platform', values: { 'ai.enabled': false } }),
    );
  });

  it('saves the cap as ai.monthlyBudgetUsd', async () => {
    let body: unknown;
    await setup(budget(), (b) => {
      body = b;
    });
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Cap in dollars');
    expect(screen.getByRole('button', { name: 'Save cap' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, '250');
    await user.click(screen.getByRole('button', { name: 'Save cap' }));
    await waitFor(() =>
      expect(body).toMatchObject({ scope: 'platform', values: { 'ai.monthlyBudgetUsd': 250 } }),
    );
  });
});
