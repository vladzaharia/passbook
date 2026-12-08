import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { renderRouted } from '../../sessions/test-router.tsx';
import { initialDraft, type Layout } from '../draft.ts';
import { DevicesStep } from './devices-step.tsx';

beforeEach(() => installDomShims());
afterEach(() => vi.unstubAllGlobals());

describe('DevicesStep plan gates', () => {
  it('keeps Operator and Customer in view, unselectable, with their plan', async () => {
    const set = vi.fn();
    const draft = initialDraft('front_desk', 'America/Los_Angeles');
    await renderRouted(
      <DevicesStep
        draft={draft}
        set={set}
        ctx={{ templates: [], staff: [] } as never}
        directions={['in']}
        layout={(l: Layout) => l === 'phone' || l === 'barcode'}
        orgId="org-1"
        meter={undefined}
        planName={undefined}
      />,
    );
    const operator = await screen.findByRole('radio', { name: /Tablet at the desk/ });
    expect(operator).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getAllByText(/Included from/).length).toBeGreaterThan(0);
    await userEvent.setup().click(operator);
    expect(set).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: /Marquee/ })).toHaveAttribute('aria-disabled', 'true');
  });
});
