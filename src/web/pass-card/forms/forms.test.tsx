import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import '../sync-barcode.ts';
import { PAPER_SPECS } from '../../../passkit/template/paper.ts';
import { formsFixture } from './fixtures.ts';
import { PassForms } from './PassForms.tsx';
import { DEFAULT_SCALE, FORM_KINDS, type FormsData } from './types.ts';

let data: FormsData;
beforeAll(async () => {
  data = await formsFixture();
});

const cap = (kind: string) => document.querySelector(`[data-kind="${kind}"]`) as HTMLElement;

describe('PassForms', () => {
  it('draws all five forms in order, numbered, with their actions', () => {
    render(<PassForms data={data} numbered />);
    const items = screen.getAllByRole('figure').filter((f) => f.hasAttribute('data-kind'));
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual([...FORM_KINDS]);
    expect(within(items[0] as HTMLElement).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Ask them to tap Open your pass.')).toBeInTheDocument();
  });

  it('marks CODE on the four forms with a code and NO CODE HERE on the email', () => {
    render(<PassForms data={data} />);
    expect(screen.getAllByText('CODE')).toHaveLength(4);
    const mail = within(cap('email'));
    expect(mail.getByText('NO CODE HERE')).toBeInTheDocument();
    expect(mail.queryByText('CODE')).toBeNull();
    expect(cap('email').querySelector('svg.pc-barcode-svg, .pp-qr')).toBeNull();
  });

  it('shows the pass on the Wallet and page forms and the facts on the email', () => {
    render(<PassForms data={data} forms={['wallet', 'page', 'email']} />);
    expect(cap('wallet').querySelector('.pc-card')).not.toBeNull();
    expect(cap('page').querySelector('.pc-barcode-svg')).not.toBeNull();
    expect(within(cap('page')).getByText(data.testNotice as string)).toBeInTheDocument();
    expect(within(cap('email')).getByText('Midnight')).toBeInTheDocument();
    expect(within(cap('email')).getByText('Open your pass')).toBeInTheDocument();
  });

  it('sizes phones at 80 %, Card at actual size and Paper at 30 %', () => {
    render(<PassForms data={data} />);
    const width = (k: string) => (cap(k).querySelector('.pf-stage') as HTMLElement).style.width;
    expect(width('wallet')).toBe(`${390 * DEFAULT_SCALE.wallet}px`);
    const mm = (size: 'cr80' | 'letter') => PAPER_SPECS[size].widthMm;
    const px = (v: number) =>
      Number.parseFloat(width(v === 1 ? 'card' : 'paper').replace(/\D*([\d.]+).*/, '$1'));
    // 1 mm is 96/25.4 px: the Card is its real 85.6 mm, Paper a third of Letter's width.
    expect(px(1)).toBeCloseTo((mm('cr80') * 96) / 25.4, 0);
    expect(px(0.3)).toBeCloseTo((mm('letter') * 0.3 * 96) / 25.4, 0);
  });

  it('takes a scale per form', () => {
    render(<PassForms data={data} forms={['wallet', 'card']} scale={{ wallet: 0.5, card: 0.5 }} />);
    expect((cap('wallet').querySelector('.pf-stage') as HTMLElement).style.width).toBe('195px');
  });

  it('draws the Paper loupe with the code, unless turned off', () => {
    const { unmount } = render(<PassForms data={data} forms={['paper']} />);
    expect(screen.getByText('Code, actual size')).toBeInTheDocument();
    expect(cap('paper').querySelectorAll('.pp-qr').length).toBe(2);
    unmount();
    render(<PassForms data={data} forms={['paper']} loupe={false} />);
    expect(screen.queryByText('Code, actual size')).toBeNull();
  });

  it('keeps only the front face of the Card', () => {
    render(<PassForms data={data} forms={['card']} />);
    expect(cap('card').querySelectorAll('.pp-fit').length).toBeGreaterThanOrEqual(1);
    expect(readFileSync('src/web/pass-card/forms/forms.css', 'utf8')).toContain(
      '.pp-fit ~ .pp-fit',
    );
  });

  it('skips Card and Paper when the data has no print design', () => {
    render(<PassForms data={{ ...data, card: undefined, paper: undefined }} />);
    expect(document.querySelectorAll('figure[data-kind]')).toHaveLength(3);
  });

  it('forces a theme on its root', () => {
    const { container } = render(<PassForms data={data} theme="dark" forms={['email']} />);
    expect(container.firstElementChild).toHaveAttribute('data-theme', 'dark');
  });

  it('passes axe in light and dark', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const { container, unmount } = render(<PassForms data={data} theme={theme} />);
      expect((await axe(container)).violations).toEqual([]);
      unmount();
    }
  });
});
