import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND_IDS } from '@/generated/brand-marks.ts';
import { BrandLockup, BrandMark, BrandPill, BrandTicket } from './brand-mark.tsx';

describe('brand marks', () => {
  it('renders every shape for every brand', () => {
    for (const id of BRAND_IDS) {
      const { container } = render(
        <>
          <BrandMark id={id} />
          <BrandMark id={id} mono />
          <BrandLockup id={id} />
          <BrandPill id={id} />
          <BrandTicket id={id} />
          <BrandTicket id={id} mono />
        </>,
      );
      expect(container.querySelectorAll('svg').length, id).toBeGreaterThanOrEqual(6);
    }
  });

  it('is decorative unless labelled', () => {
    const { container } = render(
      <>
        <BrandMark id="quadcode" />
        <BrandMark id="quadcode" label="QuadCode" />
      </>,
    );
    const [a, b] = container.querySelectorAll('[data-brand]');
    expect(a?.getAttribute('aria-hidden')).toBe('true');
    expect(b?.getAttribute('role')).toBe('img');
    expect(b?.getAttribute('aria-label')).toBe('QuadCode');
  });

  it('keeps the foil style and data attributes on the paths', () => {
    const { container } = render(<BrandMark id="quadcode" />);
    const path = container.querySelector('path');
    expect(path?.getAttribute('style')).toContain('var(--f1');
    expect(path?.getAttribute('data-origin')).toBeTruthy();
  });

  it('gives two mono tickets on one page different mask ids', () => {
    const { container } = render(
      <>
        <BrandTicket id="lobby" mono />
        <BrandTicket id="lobby" mono />
      </>,
    );
    const ids = [...container.querySelectorAll('mask')].map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
    for (const el of container.querySelectorAll('[mask]'))
      expect(ids).toContain(el.getAttribute('mask')?.slice(5, -1));
  });

  it('switches to the small form under 16 px', () => {
    const paths = (size: number) =>
      render(<BrandMark id="quadcode" size={size} />).container.querySelectorAll('path').length;
    expect(paths(14)).toBeLessThan(paths(24));
  });
});
