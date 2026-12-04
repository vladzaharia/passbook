import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import '../sync-barcode.ts';
import { PAPER_SPECS } from '../../../passkit/template/paper.ts';
import { formsFixture } from './fixtures.ts';
import { PassForms } from './PassForms.tsx';
import { placeChip } from './place.ts';
import { DEFAULT_SCALE, FORM_KINDS, type FormsData } from './types.ts';

let data: FormsData;
beforeAll(async () => {
  data = await formsFixture();
});

/** Renders, then waits for the email and page frames to get their HTML. */
async function draw(ui: ReactElement) {
  const r = render(ui);
  const frames = Array.from(document.querySelectorAll('iframe'));
  await waitFor(() => expect(frames.every((f) => f.srcdoc.length > 0)).toBe(true));
  return r;
}

const cap = (kind: string) => document.querySelector(`[data-kind="${kind}"]`) as HTMLElement;

describe('PassForms', () => {
  it('draws all five forms in order, numbered, with their actions', async () => {
    await draw(<PassForms data={data} numbered />);
    const items = screen.getAllByRole('figure').filter((f) => f.hasAttribute('data-kind'));
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual([...FORM_KINDS]);
    expect(within(items[0] as HTMLElement).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Ask them to tap Open your pass.')).toBeInTheDocument();
  });

  it('marks CODE on the four forms with a code and NO CODE HERE on the email', async () => {
    await draw(<PassForms data={data} />);
    expect(screen.getAllByRole('img', { name: 'Code here' })).toHaveLength(4);
    expect(within(cap('email')).getByRole('img', { name: 'No code here' })).toBeInTheDocument();
    expect(within(cap('email')).queryByRole('img', { name: 'Code here' })).toBeNull();
  });

  it('shows the pass on Wallet and the real email and page renderers in frames', async () => {
    await draw(<PassForms data={data} forms={['wallet', 'page', 'email']} />);
    expect(cap('wallet').querySelector('.pc-card')).not.toBeNull();
    const frame = (k: string) => cap(k).querySelector('iframe') as HTMLIFrameElement;
    await waitFor(() => expect(frame('email').srcdoc).toContain('Your pass is ready'));
    await waitFor(() => expect(frame('page').srcdoc).toContain('pc-barcode-svg'));
    expect(frame('email').srcdoc).toContain(data.template);
    expect(frame('email').srcdoc).not.toContain('pc-barcode-svg');
    expect(frame('email').getAttribute('sandbox')).toBe('allow-same-origin');
    expect(frame('page').getAttribute('sandbox')).toBe('allow-same-origin');
  });

  it("uses one identity on every form, with no Henry's data", async () => {
    await draw(<PassForms data={data} />);
    const email = cap('email').querySelector('iframe') as HTMLIFrameElement;
    await waitFor(() => expect(email.srcdoc).toContain(data.org.name));
    expect(JSON.stringify(data.passJson)).not.toMatch(/henry/i);
    expect(cap('card').textContent).toContain(data.holder);
    expect(cap('paper').textContent).toContain(data.holder);
  });

  it('sizes phones at 80 %, Card at actual size and Paper at 30 %', async () => {
    await draw(<PassForms data={data} />);
    const width = (k: string) => (cap(k).querySelector('.pf-stage') as HTMLElement).style.width;
    expect(width('wallet')).toBe(`${390 * DEFAULT_SCALE.wallet}px`);
    const mm = (size: 'cr80' | 'letter') => PAPER_SPECS[size].widthMm;
    const px = (v: number) =>
      Number.parseFloat(width(v === 1 ? 'card' : 'paper').replace(/\D*([\d.]+).*/, '$1'));
    // 1 mm is 96/25.4 px: the Card is its real 85.6 mm, Paper a third of Letter's width.
    expect(px(1)).toBeCloseTo((mm('cr80') * 96) / 25.4, 0);
    expect(px(0.3)).toBeCloseTo((mm('letter') * 0.3 * 96) / 25.4, 0);
  });

  it('takes a scale per form', async () => {
    await draw(
      <PassForms data={data} forms={['wallet', 'card']} scale={{ wallet: 0.5, card: 0.5 }} />,
    );
    expect((cap('wallet').querySelector('.pf-stage') as HTMLElement).style.width).toBe('195px');
  });

  it('draws the Paper loupe with the code, unless turned off', async () => {
    const { unmount } = await draw(<PassForms data={data} forms={['paper']} />);
    expect(screen.getByText('Code, actual size')).toBeInTheDocument();
    expect(cap('paper').querySelectorAll('.pp-qr').length).toBe(2);
    unmount();
    await draw(<PassForms data={data} forms={['paper']} loupe={false} />);
    expect(screen.queryByText('Code, actual size')).toBeNull();
  });

  it('keeps only the front face of the Card', async () => {
    await draw(<PassForms data={data} forms={['card']} />);
    const faces = Array.from(cap('card').querySelectorAll<HTMLElement>('.pp-fit'));
    expect(faces.length).toBeGreaterThan(1);
    expect(faces.map((f) => f.hidden)).toEqual(faces.map((_, i) => i > 0));
  });

  it('hides the loupe from assistive tech', async () => {
    await draw(<PassForms data={data} forms={['paper']} />);
    expect(cap('paper').querySelector('.pf-loupe')).toHaveAttribute('aria-hidden', 'true');
  });

  it('skips Card and Paper when the data has no print design', async () => {
    await draw(<PassForms data={{ ...data, card: undefined, paper: undefined }} />);
    expect(document.querySelectorAll('figure[data-kind]')).toHaveLength(3);
  });

  it('forces a theme on its root', async () => {
    const { container } = await draw(<PassForms data={data} theme="dark" forms={['email']} />);
    expect(container.firstElementChild).toHaveAttribute('data-theme', 'dark');
  });

  it('passes axe in light and dark', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const { container, unmount } = await draw(<PassForms data={data} theme={theme} />);
      expect((await axe(container, { iframes: false })).violations).toEqual([]);
      unmount();
    }
  });
});

describe('placeChip', () => {
  const chip = { w: 90, h: 22 };
  const bounds = { w: 300, h: 400 };
  const box = { x: 100, y: 100, w: 80, h: 80 };
  const hits = (a: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + chip.w && a.y < b.y + b.h && b.y < a.y + chip.h;

  it('goes above the box when there is room', async () => {
    expect(placeChip(box, chip, bounds, [])).toEqual({ x: 100, y: 72 });
  });

  it('moves below when text is above', async () => {
    const text = { x: 90, y: 60, w: 200, h: 30 };
    const at = placeChip(box, chip, bounds, [text]);
    expect(at.y).toBeGreaterThan(box.y + box.h);
    expect(hits(at, text)).toBe(false);
  });

  it('stays inside the form when the box is at the edge', async () => {
    const at = placeChip({ x: 0, y: 0, w: 80, h: 80 }, chip, bounds, []);
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.y).toBeGreaterThanOrEqual(0);
    const low = placeChip({ x: 210, y: 380, w: 80, h: 20 }, chip, bounds, []);
    expect(low.x + chip.w).toBeLessThanOrEqual(bounds.w);
    expect(low.y + chip.h).toBeLessThanOrEqual(bounds.h);
  });

  it('clamps into the form when nothing is free', async () => {
    const wall = { x: 0, y: 0, w: 300, h: 400 };
    const at = placeChip(box, chip, bounds, [wall]);
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + chip.w).toBeLessThanOrEqual(bounds.w);
  });
});
