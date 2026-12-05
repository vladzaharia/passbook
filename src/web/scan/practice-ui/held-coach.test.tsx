import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import '../../lib/test-utils.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import { HeldCoach } from './held-coach.tsx';
import type { CoachView } from './view.ts';

const VIEW = { counter: 'Step 3 of 5', icon: 'approve' } as CoachView;

afterEach(() => {
  for (const el of document.querySelectorAll('.scan-tray')) el.remove();
});

describe('HeldCoach', () => {
  it('shows the usual coach until a PIN tray opens, then one line above it', async () => {
    render(
      <HeldCoach view={VIEW}>
        <p>full coach</p>
      </HeldCoach>,
    );
    expect(screen.getByText('full coach')).toBeInTheDocument();
    const tray = document.createElement('div');
    tray.className = 'scan-tray';
    await act(async () => {
      document.body.append(tray);
    });
    const held = await screen.findByTestId('coach-held');
    expect(held).toHaveTextContent(`Step 3 of 5${COACH_EXTRA_COPY.approvalHeld}`);
    expect(screen.queryByText('full coach')).toBeNull();
    await act(async () => {
      tray.remove();
    });
    expect(await screen.findByText('full coach')).toBeInTheDocument();
  });
});
