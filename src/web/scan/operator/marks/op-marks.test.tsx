import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND as BADGEIN } from '@/generated/brand-marks/badgein.ts';
import { DisplayChip } from '../../display/chip.tsx';
import { hasFeatureName, MarkedText, OpBadgeIn } from './op-marks.tsx';

describe('OpBadgeIn', () => {
  it("is BadgeIn's mark, named for assistive tech", () => {
    const { container } = render(<OpBadgeIn />);
    expect(container.querySelector('[data-brand="badgein"]')).not.toBeNull();
    expect(container.querySelector(`[aria-label="${BADGEIN.name}"]`)).not.toBeNull();
  });
});

describe('a chip that names a feature', () => {
  const chip = { id: 'c', text: 'LiveCode not accepted', tone: 'warn', icon: 'info' } as never;
  it('carries the mark in place of its icon, in the shared chip', () => {
    const { container } = render(
      <DisplayChip chip={chip} renderText={(t) => <MarkedText text={t} />} />,
    );
    expect(container.querySelector('.sd-chip [data-brand="livecode"]')).not.toBeNull();
    expect(container.querySelector('.sd-chip > svg')).toBeNull();
  });
  it('is unchanged without renderText', () => {
    const { container } = render(<DisplayChip chip={chip} />);
    expect(container.querySelector('.sd-chip > svg')).not.toBeNull();
    expect(container.querySelector('[data-brand]')).toBeNull();
  });
});

describe('MarkedText', () => {
  it('puts a mark before each feature name', () => {
    const { container } = render(<MarkedText text="LiveCode not accepted here." />);
    expect(container.querySelector('[data-brand="livecode"]')).not.toBeNull();
    expect(container.textContent).toContain('LiveCode not accepted here.');
  });

  it('uses the Tag mark for a Basic tag', () => {
    const { container } = render(<MarkedText text="Basic tag not accepted." />);
    expect(container.querySelector('[data-brand="tag"]')).not.toBeNull();
  });

  it('shows Greenlight as its lockup', () => {
    const { container } = render(<MarkedText text="Needs a Greenlight" />);
    expect(
      container.querySelector('[data-brand="greenlight"][data-brand-shape="lockup"]'),
    ).not.toBeNull();
  });

  it('leaves other words alone', () => {
    expect(hasFeatureName('Scan code not accepted')).toBe(false);
    const { container } = render(<MarkedText text="Scan code" />);
    expect(container.querySelector('[data-brand]')).toBeNull();
  });
});
