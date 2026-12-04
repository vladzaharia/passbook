import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReviewPreview, reviewConsequences, reviewSections } from './review-step.tsx';
import type { ChangeWizard } from './use-change-wizard.ts';

const data = {
  targeted: 1240,
  unchanged: 0,
  blocked: [],
  notified: 0,
  silent: 1240,
  overBudget: 0,
  estimated: true,
  samples: [
    {
      passId: 'p1',
      title: 'Seed 1',
      changes: [],
    },
  ],
};

const wizard = (isFetching: boolean, kind = 'fields') =>
  ({
    preview: { data, isFetching, isError: false },
    notify: false,
    tellable: false,
    kind,
    startMs: null,
    rows: [{ id: 'r', key: 'name', op: 'set', value: 'Sam', amount: '1', unit: 'Y' }],
    fields: [{ key: 'name', label: 'Member name' }],
    timeZone: 'America/Los_Angeles',
  }) as unknown as ChangeWizard;

describe('the review step while it re-checks', () => {
  it('keeps the last counts on screen and shows a loading rail', async () => {
    const { container } = render(<ReviewPreview w={wizard(true)} picked={undefined} />);
    expect(screen.getByText('Will change')).toBeInTheDocument();
    expect(screen.getAllByText('Seed 1')).not.toHaveLength(0);
    await waitFor(() => expect(container.querySelector('.wl-rail')).not.toBeNull());
  });

  it('shows no rail when nothing is being fetched', () => {
    const { container } = render(<ReviewPreview w={wizard(false)} picked={undefined} />);
    expect(container.querySelector('.wl-rail')).toBeNull();
  });
});

describe('the review bands and what happens', () => {
  it('names the passes, the change and the holders, the passes band with no Edit', () => {
    const bands = reviewSections(wizard(false), '1,240 passes');
    expect(bands.map((b) => b.title)).toEqual(['Passes', 'Change', 'Holders']);
    expect(bands[0]?.edit).toBe(false);
    expect(bands[1]?.rows?.[0]).toMatchObject({ title: 'Member name', line: 'set to Sam' });
  });

  it('leaves the holders band out for a void', () => {
    expect(reviewSections(wizard(false, 'void'), 'x').map((b) => b.title)).toEqual([
      'Passes',
      'Change',
    ]);
  });

  it('says the update, and the undo only when the run can be undone', () => {
    const lines = (kind: string) =>
      reviewConsequences(wizard(false, kind), data as never).map((c) => c.text);
    expect(lines('fields')).toEqual([
      '1,240 passes update.',
      'You can undo it for 24 hours. Restores silently.',
    ]);
    expect(lines('void')).toEqual([
      '1,240 passes are voided.',
      'You can undo it for 24 hours. Restores silently.',
    ]);
    expect(lines('design')).toEqual(['1,240 passes move to the latest design.']);
  });
});
