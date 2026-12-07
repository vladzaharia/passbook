import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Cue } from './cue.tsx';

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
});
