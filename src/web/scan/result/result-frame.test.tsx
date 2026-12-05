import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResultFrame, useResultFrameSetting } from './result-frame.tsx';

const frame = (c: HTMLElement) => c.querySelector('.scan-frame');

describe('ResultFrame', () => {
  it('defaults the org setting to on, behind one accessor', () => {
    expect(useResultFrameSetting()).toBe(true);
  });

  it('shows the state colour for the tint, and nothing for none', () => {
    const { container, rerender } = render(<ResultFrame tint="none" />);
    expect(container.firstElementChild).toHaveAttribute('data-tint', 'none');
    rerender(<ResultFrame tint="red" />);
    expect(container.firstElementChild).toHaveAttribute('data-tint', 'red');
    expect(frame(container)).toHaveAttribute('data-kind', 'red');
  });

  it('keeps the last colour while the frame fades out', () => {
    const { container, rerender } = render(<ResultFrame tint="green" />);
    rerender(<ResultFrame tint="none" />);
    expect(frame(container)).toHaveAttribute('data-kind', 'green');
  });

  it('restarts on a new scan with the frame already up, and not on a rerender', () => {
    const { container, rerender } = render(<ResultFrame tint="green" restartKey="a" />);
    const first = frame(container);
    expect(first).not.toHaveAttribute('data-restart');
    rerender(<ResultFrame tint="green" restartKey="a" />);
    expect(frame(container)).toBe(first);
    rerender(<ResultFrame tint="green" restartKey="b" />);
    expect(frame(container)).not.toBe(first);
    expect(frame(container)).toHaveAttribute('data-restart');
  });

  it('omits the frame when the setting is off and keeps a full wash off the scanner', () => {
    const off = render(<ResultFrame tint="green" frame={false} />);
    expect(frame(off.container)).toBeNull();
    const full = render(<ResultFrame tint="green" windowed={false} />);
    expect(full.container.querySelector('.scan-scrim')).not.toBeNull();
    expect(full.container.firstElementChild).not.toHaveAttribute('data-windowed');
  });
});
