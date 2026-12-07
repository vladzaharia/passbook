import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/web/lib/test-utils.tsx';
import { HOUR, incident, NOW, serve, update } from './incident-fixtures.ts';

const many = (n: number) =>
  incident({
    updates: Array.from({ length: n }, (_, i) =>
      update(`m${n - i}`, { postedAt: NOW - (i + 1) * 2 * HOUR }),
    ),
  });
const open = (inc: unknown) =>
  renderApp('/admin/platform/incidents/i1', { session: 'admin', handlers: serve(inc).handlers });

describe('incident detail: long timelines', () => {
  it('shows the latest 5 of 50 and expands in place', async () => {
    await open(many(50));
    const button = await screen.findByRole('button', { name: 'Show all 50 updates' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByText(/^Text m/)).toHaveLength(5);
    await userEvent.click(button);
    expect(screen.getAllByText(/^Text m/)).toHaveLength(50);
    const fewer = screen.getByRole('button', { name: 'Show fewer' });
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(fewer);
    expect(screen.getAllByText(/^Text m/)).toHaveLength(5);
  });

  it('has no button for 5 updates', async () => {
    await open(many(5));
    expect(await screen.findAllByText(/^Text m/)).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /Show (all|fewer)/ })).toBeNull();
  });
});
