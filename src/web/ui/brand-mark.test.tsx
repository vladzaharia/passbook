import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { MODE as badge } from '@/generated/brand-marks/greenlight-badge.ts';
import { MODE as pin } from '@/generated/brand-marks/greenlight-pin.ts';
import { MODE as remote } from '@/generated/brand-marks/greenlight-remote.ts';
import { BRAND_IDS, BRAND_MARKS } from '@/generated/brand-marks.ts';
import { BrandLockup, BrandMark, BrandPill, BrandTicket } from './brand-mark.tsx';

describe('brand marks', () => {
  it('renders every shape for every brand', () => {
    for (const id of BRAND_IDS) {
      const { container } = render(
        <>
          <BrandMark brand={BRAND_MARKS[id]} />
          <BrandMark brand={BRAND_MARKS[id]} mono />
          <BrandLockup brand={BRAND_MARKS[id]} />
          <BrandPill brand={BRAND_MARKS[id]} />
          <BrandTicket brand={BRAND_MARKS[id]} />
          <BrandTicket brand={BRAND_MARKS[id]} mono />
        </>,
      );
      expect(container.querySelectorAll('svg').length, id).toBeGreaterThanOrEqual(6);
    }
  });

  it('is decorative unless labelled', () => {
    const { container } = render(
      <>
        <BrandMark brand={BRAND_MARKS.quadcode} />
        <BrandMark brand={BRAND_MARKS.quadcode} label="QuadCode" />
      </>,
    );
    const [a, b] = container.querySelectorAll('[data-brand]');
    expect(a?.getAttribute('aria-hidden')).toBe('true');
    expect(b?.getAttribute('role')).toBe('img');
    expect(b?.getAttribute('aria-label')).toBe('QuadCode');
  });

  it('keeps the foil style and data attributes on the paths', () => {
    const { container } = render(<BrandMark brand={BRAND_MARKS.quadcode} />);
    const path = container.querySelector('path');
    expect(path?.getAttribute('style')).toContain('var(--f1');
    expect(path?.getAttribute('data-origin')).toBeTruthy();
  });

  it('gives two mono tickets on one page different mask ids', () => {
    const { container } = render(
      <>
        <BrandTicket brand={BRAND_MARKS.lobby} mono />
        <BrandTicket brand={BRAND_MARKS.lobby} mono />
      </>,
    );
    const ids = [...container.querySelectorAll('mask')].map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
    for (const el of container.querySelectorAll('[mask]'))
      expect(ids).toContain(el.getAttribute('mask')?.slice(5, -1));
  });

  it('switches to the small form under 16 px', () => {
    for (const id of BRAND_IDS) {
      const svg = (size: number) =>
        render(<BrandMark brand={BRAND_MARKS[id]} size={size} />).container.querySelector('svg')
          ?.outerHTML;
      expect(svg(14), id).not.toBe(svg(24));
    }
  });

  it('keeps a lockup and pill name readable unless labelled', () => {
    const { container } = render(
      <>
        <BrandLockup brand={BRAND_MARKS.lobby} />
        <BrandPill brand={BRAND_MARKS.lobby} />
      </>,
    );
    for (const host of container.querySelectorAll('[data-brand]')) {
      expect(host.getAttribute('aria-hidden')).toBeNull();
      expect(host.textContent).toBe('Lobby');
      expect(host.querySelector('.pb-brand-mark')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('uses the small one-colour form below 16 px and in the pill', () => {
    for (const id of BRAND_IDS) {
      const svg = (el: ReactElement) =>
        render(el)
          .container.querySelector('svg')
          ?.outerHTML.replace(/~\S+?(?=["')])/g, '');
      const brand = BRAND_MARKS[id];
      const small = svg(<BrandMark brand={brand} mono size={14} />);
      expect(brand.smallMono, `${id} has a small mono form`).toBeTruthy();
      expect(small, id).toBeTruthy();
      expect(small?.match(/<path\b/g)?.length ?? 0, `${id} small mono has paths`).toBeGreaterThan(
        0,
      );
      expect(small, id).not.toBe(svg(<BrandMark brand={brand} mono />));
      expect(svg(<BrandPill brand={brand} mono />), id).toBe(small);
    }
  });

  it('paints mono forms with currentColor only, so the host sets the colour', () => {
    for (const id of BRAND_IDS) {
      const b = BRAND_MARKS[id];
      const { container } = render(
        <div style={{ color: 'rgb(1, 2, 3)' }}>
          <BrandMark brand={b} mono />
          <BrandMark brand={b} mono size={14} />
          <BrandLockup brand={b} mono />
          <BrandPill brand={b} mono />
          <BrandTicket brand={b} mono />
        </div>,
      );
      for (const el of container.querySelectorAll('svg *')) {
        if (el.closest('mask')) continue; // masks use white and black as alpha, not ink
        for (const attr of ['fill', 'stroke']) {
          const v = el.getAttribute(attr);
          if (v && v !== 'none') expect(v, `${id} ${attr}`).toBe('currentColor');
        }
        const style = el.getAttribute('style') ?? '';
        expect(style, id).not.toMatch(/var\(--f|#[0-9a-f]{3}/i);
      }
      expect(container.innerHTML, id).toContain('currentColor');
    }
  });

  it('paints the mode icons mono with currentColor only', () => {
    for (const m of [badge, remote, pin]) {
      const data = { ...BRAND_MARKS.greenlight, ...m, id: 'greenlight', small: null };
      const { container } = render(
        <div style={{ color: 'rgb(1, 2, 3)' }}>
          <BrandMark brand={data} mono />
        </div>,
      );
      for (const el of container.querySelectorAll('svg *')) {
        for (const attr of ['fill', 'stroke']) {
          const v = el.getAttribute(attr);
          if (v && v !== 'none') expect(v, `${m.id} ${attr}`).toBe('currentColor');
        }
        const style = el.getAttribute('style') ?? '';
        expect(style, m.id).not.toMatch(/var\(--f|#[0-9a-f]{3}/i);
      }
      expect(container.innerHTML.toLowerCase(), m.id).toContain('currentcolor');
    }
  });
});
