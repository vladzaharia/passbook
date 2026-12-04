import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/web/lib/test-utils.tsx';
import { EventDialog } from './event-dialog.tsx';
import { scheduleSummary } from './event-draft.ts';

vi.mock('../eligible-template-picker.tsx', () => ({
  EligibleTemplatePicker: ({ onChange }: { onChange: (ids: string[]) => void }) => (
    <button type="button" onClick={() => onChange(['t1', 't2'])}>
      Pick templates
    </button>
  ),
}));

const at = (local: string) => ({ local, zone: 'America/Los_Angeles' });

describe('scheduleSummary', () => {
  it('names one evening as a day and a span, and a longer run as two days', () => {
    expect(scheduleSummary(at('2026-12-04T18:00'), at('2026-12-04T23:00'))).toBe(
      'Dec 4, 6:00 PM–11:00 PM',
    );
    expect(scheduleSummary(at('2026-12-04T10:30'), at('2026-12-04T23:00'))).toBe(
      'Dec 4, 10:30 AM–11:00 PM',
    );
    expect(scheduleSummary(at('2026-12-04T18:00'), at('2026-12-06T02:00'))).toBe('Dec 4 – Dec 6');
    expect(scheduleSummary(null, at('2026-12-04T23:00'))).toBeUndefined();
  });
});

describe('EventDialog', () => {
  it('shows values on the rail and a banded Review with what happens', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EventDialog orgId="o1" onClose={() => {}} />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New event' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Gala');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Pick templates' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.type(await within(dialog).findByLabelText(/^Scanning opens/), '2026-12-04T18:00');
    await user.type(within(dialog).getByLabelText(/^Scanning closes/), '2026-12-04T23:00');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByRole('heading', { name: 'Set the limits' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /^Event\s*Gala/ })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /^Passes\s*2 templates/ })).toBeVisible();
    expect(
      within(dialog).getByRole('button', { name: /^Schedule\s*Dec 4, 6:00 PM–11:00 PM/ }),
    ).toBeVisible();
    await user.click(within(dialog).getByRole('switch', { name: 'Limit capacity' }));
    const capacity = within(dialog).getByRole('spinbutton', { name: 'Capacity' });
    expect(capacity).toHaveValue(null);
    await user.type(capacity, '250');
    await user.click(within(dialog).getByRole('radio', { name: /^Refuse/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByRole('heading', { name: 'Check and create' })).toBeVisible();
    for (const band of ['Event', 'Passes', 'Schedule', 'Limits']) {
      expect(within(dialog).getByRole('region', { name: band })).toBeVisible();
    }
    const limits = within(dialog).getByRole('region', { name: 'Limits' });
    expect(within(limits).getByText('Full refuses')).toBeVisible();
    expect(within(dialog).getByText('Holders’ passes show this event.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Edit event' }));
    expect(await within(dialog).findByRole('heading', { name: 'Name the event' })).toBeVisible();
  });
});
