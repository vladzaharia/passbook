import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useCommit } from './print-commit.ts';

function Field({ onCommit }: { onCommit: (v: string) => void }) {
  const { props, nonce } = useCommit((v) => {
    onCommit(v);
    return undefined;
  });
  return <input aria-label="f" key={nonce} defaultValue="" {...props} />;
}

function Step({ onCommit }: { onCommit: (v: string) => void }) {
  const [step, setStep] = useState(0);
  return step === 0 ? (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setStep(1);
      }}
    >
      <Field onCommit={onCommit} />
      <button type="submit">Next</button>
    </form>
  ) : (
    <p>next step</p>
  );
}

describe('useCommit', () => {
  it('commits on Enter, before the form submit moves to another step', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Step onCommit={onCommit} />);
    await user.type(screen.getByLabelText('f'), 'seat{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('seat');
    expect(screen.getByText('next step')).toBeInTheDocument();
  });

  it('flushes a draft when the field unmounts without a blur', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const { rerender } = render(<Field onCommit={onCommit} />);
    await user.type(screen.getByLabelText('f'), 'row');
    rerender(<p>gone</p>);
    expect(onCommit).toHaveBeenCalledWith('row');
  });
});
