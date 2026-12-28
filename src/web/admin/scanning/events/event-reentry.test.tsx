import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import '@/web/lib/test-utils.tsx';
import { type EventDraft, eventBody, eventDraft, eventPatch } from './event-draft.ts';
import { EventReview } from './event-review.tsx';
import { StepLimits } from './event-steps.tsx';

it('lets staff choose re-entry for first admissions and reflects it in review and save', async () => {
  function Editor() {
    const [draft, setDraft] = useState<EventDraft>({
      ...eventDraft(),
      capacity: '50',
      arrivals: '150',
    });
    return (
      <>
        <StepLimits
          draft={draft}
          set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          errors={{}}
          clear={vi.fn()}
          allowGuests
        />
        <EventReview draft={draft} onEdit={vi.fn()} />
        <output>{JSON.stringify(eventBody(draft, 'o1', 'UTC'))}</output>
      </>
    );
  }
  render(<Editor />);
  expect(screen.getByRole('radio', { name: /Not allowed/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(screen.getByText('No re-entry')).toBeInTheDocument();
  expect(screen.getByText('50 maximum inside')).toBeInTheDocument();
  expect(screen.getByText('150 first admissions')).toBeInTheDocument();
  expect(screen.getByText(/"reentry":false/)).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('radio', { name: /^Allowed/ }));
  expect(screen.getByText('Re-entry allowed')).toBeInTheDocument();
  expect(screen.getByText(/"reentry":true/)).toBeInTheDocument();
});

it('omits frozen fields from edits and preserves ordinary event settings', () => {
  const draft = { ...eventDraft(), capacity: '50', arrivals: '150', reentry: true };
  const frozen = eventPatch(draft, 'o1', 'UTC', true);
  for (const field of [
    'unitAdmission',
    'capacity',
    'hardLimit',
    'opensAt',
    'closesAt',
    'timeZone',
    'reentry',
  ]) {
    expect(frozen).not.toHaveProperty(field);
  }
  expect(eventPatch(draft, 'o1', 'UTC', false)).toMatchObject({ capacity: 50, reentry: true });
  expect(eventPatch(draft, 'o1', 'UTC', false)).not.toHaveProperty('unitAdmission');
});
