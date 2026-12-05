import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyKioskDraft } from './kiosk-draft.ts';
import { KioskReview } from './kiosk-review.tsx';

describe('kiosk review door line', () => {
  it.each(['Mon to Fri 9 am to 5 pm', 'Any time'])('shows the zone once after %s', (hours) => {
    render(
      <KioskReview
        draft={{ ...emptyKioskDraft('Front door'), preset: 'custom' }}
        presetLabel="Blank"
        presetLine="You set every option"
        templateName={undefined}
        agreementNames={[]}
        timeZone="America/Los_Angeles"
        addsToSession={false}
        sessionHours={hours}
        onEdit={() => undefined}
      />,
    );
    const line = screen.getByText(new RegExp(`${hours} · Los Angeles \\(PT\\)$`));
    expect(line.textContent).not.toContain('((');
    expect(line.textContent).not.toMatch(/\(Los Angeles/);
  });
});
