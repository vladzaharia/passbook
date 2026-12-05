import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ScanShell } from './scan-shell.tsx';

const tint = (c: HTMLElement) => c.querySelector('.scan-tint') as HTMLElement;

describe('ScanShell result frame by device', () => {
  it('draws the frame and a windowed wash on a scanner device (handheld, tablet)', () => {
    const { container } = render(<ScanShell surface="phone" tint="green" />);
    expect(container.querySelector('.scan-frame')).not.toBeNull();
    expect(tint(container)).toHaveAttribute('data-windowed');
    expect(tint(container)).toHaveAttribute('data-frame');
    expect(container.querySelector('.scan-scrim')).toBeNull();
  });

  it.each(['operator', 'duo'] as const)('draws no frame and no camera window on %s', (surface) => {
    const { container } = render(<ScanShell surface={surface} tint="red" />);
    expect(container.querySelector('.scan-frame')).toBeNull();
    expect(tint(container)).not.toHaveAttribute('data-frame');
    expect(tint(container)).not.toHaveAttribute('data-windowed');
    expect(container.querySelector('.scan-scrim')).toBeNull();
    expect(container.querySelector('.scan-wash[data-kind="red"]')).not.toBeNull();
  });
});
