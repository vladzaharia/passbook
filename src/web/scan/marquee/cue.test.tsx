import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Cue } from './cue.tsx';
import { MarqueeScreen } from './marquee-screen.tsx';

describe('Cue', () => {
  it('draws the ways and the arrow by default', () => {
    const { container } = render(<Cue edge="top" nfc={true} />);
    expect(container.querySelector('.cue-ways')).not.toBeNull();
    expect(container.querySelector('.cue-ar')).not.toBeNull();
  });
  it('keeps only the arrow when the how-to list is on screen', () => {
    const { container } = render(<Cue edge="top" nfc={true} bare />);
    expect(container.querySelector('.cue-ways')).toBeNull();
    expect(container.querySelector('.cue-ar')).not.toBeNull();
    expect(container.textContent).toBe('');
  });
  it.each([
    ['greeting', true],
    ['split', true],
    ['desk', true],
    ['line', false],
    ['strip', false],
    ['frame', false],
    ['validator', false],
  ] as const)('on %s with how-to on, bare is %s', (preset, bare) => {
    const { container } = render(
      <MarqueeScreen
        tone="ready"
        replay={0}
        brandName="Henry"
        logoUrl={null}
        preset={preset}
        howto
        modules={<div />}
      />,
    );
    expect(container.querySelector('.cue-ar')).not.toBeNull();
    expect(container.querySelector('.cue-ways') === null).toBe(bare);
  });
});
