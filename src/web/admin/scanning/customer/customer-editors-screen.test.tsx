import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BrightnessField } from './customer-editors-screen.tsx';

const stored = { mode: 'fixed', ready: 80, idle: 40, fixed: 60, idleAfterMin: 5, sleep: [] };

describe('BrightnessField', () => {
  it('does not emit an invalid edit and reports it', () => {
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    render(
      <BrightnessField value={stored} onChange={onChange} timeZone="UTC" onInvalid={onInvalid} />,
    );
    const level = screen.getAllByRole('spinbutton')[0] as HTMLElement;
    fireEvent.change(level, { target: { value: '1' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenLastCalledWith(true);
  });

  it('resyncs and clears the flag when a new value arrives', () => {
    const onInvalid = vi.fn();
    const { rerender } = render(
      <BrightnessField value={stored} onChange={vi.fn()} timeZone="UTC" onInvalid={onInvalid} />,
    );
    fireEvent.change(screen.getAllByRole('spinbutton')[0] as HTMLElement, {
      target: { value: '1' },
    });
    expect(onInvalid).toHaveBeenLastCalledWith(true);
    rerender(
      <BrightnessField
        value={{ ...stored, ready: 90 }}
        onChange={vi.fn()}
        timeZone="UTC"
        onInvalid={onInvalid}
      />,
    );
    expect(onInvalid).toHaveBeenLastCalledWith(false);
  });
});
