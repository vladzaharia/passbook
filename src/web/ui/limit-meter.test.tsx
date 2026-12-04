import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { LimitMeter } from './limit-meter.tsx';

const noun = { one: 'console user', other: 'console users' };
const plan = { id: 'standard', name: 'Season Pass' };

describe('LimitMeter', () => {
  it('shows used of limit with the plan and no Upgrade below the limit', () => {
    render(
      <LimitMeter used={4} limit={10} noun={noun} plan={plan} upgradeHref="/plan" error="Full." />,
    );
    expect(screen.getByText(/4 of 10 console users/)).toBeTruthy();
    expect(screen.getByText('Season Pass')).toBeTruthy();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('Full.')).toBeNull();
  });

  it('turns full with Upgrade and the error', () => {
    const { container } = render(
      <LimitMeter
        used={10}
        limit={10}
        noun={noun}
        plan={plan}
        upgradeHref="/plan"
        error="No seats left."
      />,
    );
    expect(screen.getByRole('link', { name: 'Upgrade →' })).toHaveAttribute('href', '/plan');
    expect(screen.getByText('No seats left.')).toBeTruthy();
    expect(container.querySelector('.border-danger')).not.toBeNull();
  });

  it('shows the plan name only when the viewer cannot manage it', () => {
    render(<LimitMeter used={10} limit={10} noun={noun} plan={plan} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Season Pass')).toBeTruthy();
  });

  it('uses the singular for a limit of one', () => {
    render(<LimitMeter used={0} limit={1} noun={noun} />);
    expect(screen.getByText(/0 of 1 console user$/)).toBeTruthy();
  });

  it('announces the full error with an alert icon', () => {
    render(<LimitMeter used={10} limit={10} noun={noun} error="Full." />);
    expect(screen.getByRole('alert').querySelector('svg')).not.toBeNull();
  });
});
