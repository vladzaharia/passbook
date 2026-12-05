import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { NumberStepper } from './number-stepper.tsx';
import { SegmentedControl } from './segmented-control.tsx';

function Harness({ start = 5 }: { start?: number }) {
  const [value, setValue] = useState(start);
  return (
    <NumberStepper
      label="Limit"
      value={value}
      min={1}
      max={60}
      unit="per hour"
      onValueChange={setValue}
    />
  );
}

describe('NumberStepper', () => {
  it('steps with the buttons and stops at the bounds', async () => {
    const user = userEvent.setup();
    render(<Harness start={2} />);
    const spin = screen.getByRole('spinbutton', { name: 'Limit' });
    await user.click(screen.getByRole('button', { name: 'Decrease Limit' }));
    expect(spin).toHaveAttribute('aria-valuenow', '1');
    expect(screen.getByRole('button', { name: 'Decrease Limit' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Increase Limit' }));
    expect(spin).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('per hour')).toBeInTheDocument();
  });

  it('takes arrow, Page and Home/End keys', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const spin = screen.getByRole('spinbutton', { name: 'Limit' });
    spin.focus();
    await user.keyboard('{ArrowUp}');
    expect(spin).toHaveAttribute('aria-valuenow', '6');
    await user.keyboard('{PageUp}');
    expect(spin).toHaveAttribute('aria-valuenow', '16');
    await user.keyboard('{End}');
    expect(spin).toHaveAttribute('aria-valuenow', '60');
    await user.keyboard('{Home}');
    expect(spin).toHaveAttribute('aria-valuenow', '1');
  });
});

describe('SegmentedControl tone and mark', () => {
  it('marks the saved value and carries the warn tone', () => {
    render(
      <SegmentedControl
        label="Level"
        options={[
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' },
        ]}
        value="low"
        tone="warn"
        marked="high"
        onValueChange={() => {}}
      />,
    );
    expect(screen.getByRole('radiogroup', { name: 'Level' })).toHaveAttribute('data-tone', 'warn');
    expect(screen.getByRole('radio', { name: 'High' })).toContainElement(
      screen.getByTestId('seg-mark'),
    );
  });
});
