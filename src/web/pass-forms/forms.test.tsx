import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../pass-card/sync-barcode.ts';
import { PAPER_SPECS } from '../../passkit/template/paper.ts';
import { formsFixture } from './fixtures.ts';
import { PassForms } from './PassForms.tsx';
import { placeChip } from './place.ts';
import { EMAIL_FRAME, pageFrame } from './render-html.ts';
import workerSrc from './render-html.worker.test.ts?raw';
import { DEFAULT_SCALE, FORM_KINDS, type FormsData } from './types.ts';

const snapshots = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../../public/forms-preview/*.html', {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ).map(([path, html]) => [`/forms-preview/${path.split('/').pop()}`, html]),
);
let data: FormsData;
beforeAll(async () => {
  // jsdom has no canvas; the code art falls back as it does without one, minus the console noise.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  data = await formsFixture();
});

describe('rendered snapshots', () => {
  it('the frames point at exactly the files the worker test writes, under public/', () => {
    const files = Object.keys(import.meta.glob('../../../public/forms-preview/*')).map(
      (f) => f.split('/').pop() as string,
    );
    const frames = [EMAIL_FRAME, pageFrame(undefined), pageFrame('light'), pageFrame('dark')];
    expect(new Set(frames.map((f) => f.replace('/forms-preview/', '')))).toEqual(new Set(files));
    const written = [...workerSrc.matchAll(/['/]([a-z-]+\.html)['`]/g)].map((m) => m[1]);
    expect(new Set(written.filter((f) => f !== 'email.html'))).toEqual(
      new Set(files.filter((f) => f !== 'email.html')),
    );
  });

  it('are served as documents, not srcdoc, so the embedder policy cannot block their styles', async () => {
    draw(<PassForms data={data} forms={['page', 'email']} />);
    for (const frame of Array.from(document.querySelectorAll('iframe'))) {
      expect(frame.hasAttribute('srcdoc')).toBe(false);
      expect(frame.getAttribute('src')).toMatch(/^\/forms-preview\/[a-z-]+\.html$/);
    }
  });
});

/** Renders the forms. */
function draw(ui: ReactElement) {
  return render(ui);
}

const cap = (kind: string) => document.querySelector(`[data-kind="${kind}"]`) as HTMLElement;

describe('PassForms', () => {
  it('draws all five forms in order, numbered, with their actions', async () => {
    draw(<PassForms data={data} numbered />);
    const items = screen.getAllByRole('figure').filter((f) => f.hasAttribute('data-kind'));
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual([...FORM_KINDS]);
    expect(within(items[0] as HTMLElement).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Ask them to tap Open your pass.')).toBeInTheDocument();
  });

  it('marks CODE on the four forms with a code and NO CODE HERE on the email', async () => {
    draw(<PassForms data={data} />);
    expect(screen.getAllByRole('img', { name: 'Code here' })).toHaveLength(4);
    expect(within(cap('email')).getByRole('img', { name: 'No code here' })).toBeInTheDocument();
    expect(within(cap('email')).queryByRole('img', { name: 'Code here' })).toBeNull();
  });

  it('shows the pass on Wallet and the real email and page renderers in frames', async () => {
    draw(<PassForms data={data} forms={['wallet', 'page', 'email']} />);
    expect(cap('wallet').querySelector('.pc-card')).not.toBeNull();
    const frame = (k: string) => cap(k).querySelector('iframe') as HTMLIFrameElement;
    expect(frame('email').getAttribute('src')).toBe(EMAIL_FRAME);
    expect(frame('page').getAttribute('src')).toBe(pageFrame(undefined));
    expect(snapshots[EMAIL_FRAME]).toContain('Your pass is ready');
    expect(snapshots[EMAIL_FRAME]).toContain(data.template);
    expect(snapshots[EMAIL_FRAME]).not.toContain('pc-barcode-svg');
    expect(snapshots[pageFrame(undefined)]).toContain('pc-barcode-svg');
    expect(frame('email').getAttribute('sandbox')).toBe('allow-same-origin');
    expect(frame('page').getAttribute('sandbox')).toBe('allow-same-origin');
  });

  it("uses one identity on every form, with no Henry's data", async () => {
    draw(<PassForms data={data} />);
    expect(snapshots[EMAIL_FRAME]).toContain(data.org.name);
    expect(JSON.stringify(data.passJson)).not.toMatch(/henry/i);
    expect(cap('card').textContent).toContain(data.holder);
    expect(cap('paper').textContent).toContain(data.holder);
  });

  it('sizes phones at 80 %, Card at actual size and Paper at 30 %', async () => {
    draw(<PassForms data={data} />);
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
    draw(<PassForms data={data} forms={['wallet', 'card']} scale={{ wallet: 0.5, card: 0.5 }} />);
    expect((cap('wallet').querySelector('.pf-stage') as HTMLElement).style.width).toBe('195px');
  });

  it('draws the Paper loupe with the code, unless turned off', async () => {
    const { unmount } = draw(<PassForms data={data} forms={['paper']} />);
    expect(screen.getByText('Code, actual size')).toBeInTheDocument();
    expect(cap('paper').querySelectorAll('.pp-qr').length).toBe(2);
    unmount();
    draw(<PassForms data={data} forms={['paper']} loupe={false} />);
    expect(screen.queryByText('Code, actual size')).toBeNull();
  });

  it('keeps only the front face of the Card', async () => {
    draw(<PassForms data={data} forms={['card']} />);
    const faces = Array.from(cap('card').querySelectorAll<HTMLElement>('.pp-fit'));
    expect(faces.length).toBeGreaterThan(1);
    expect(faces.map((f) => f.hidden)).toEqual(faces.map((_, i) => i > 0));
  });

  it('hides the loupe from assistive tech', async () => {
    draw(<PassForms data={data} forms={['paper']} />);
    expect(cap('paper').querySelector('.pf-loupe')).toHaveAttribute('aria-hidden', 'true');
  });

  it('skips Card and Paper when the data has no print design', async () => {
    draw(<PassForms data={{ ...data, card: undefined, paper: undefined }} />);
    expect(document.querySelectorAll('figure[data-kind]')).toHaveLength(3);
  });

  it('forces a theme on its root', async () => {
    const { container } = draw(<PassForms data={data} theme="dark" forms={['email']} />);
    expect(container.firstElementChild).toHaveAttribute('data-theme', 'dark');
  });

  it('passes axe in light and dark', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const { container, unmount } = draw(<PassForms data={data} theme={theme} />);
      expect((await axe(container, { iframes: false })).violations).toEqual([]);
      unmount();
    }
  });
});

describe('placeChip', () => {
  const chip = { w: 90, h: 22 };
  const bounds = { x: 0, y: 0, w: 300, h: 400 };
  const box = { x: 100, y: 100, w: 80, h: 80 };
  type R = { x: number; y: number; w: number; h: number };
  const over = (at: { x: number; y: number }, b: R) =>
    at.x < b.x + b.w && b.x < at.x + chip.w && at.y < b.y + b.h && b.y < at.y + chip.h;
  // The code with its plate and brackets: what the shots showed the chip sitting on.
  const plate = { x: box.x - 20, y: box.y - 20, w: box.w + 40, h: box.h + 40 };

  it('goes above the code, clear of its brackets, when there is room', () => {
    const at = placeChip(box, chip, bounds, []);
    expect(at.y + chip.h).toBeLessThan(box.y - 6);
  });

  it('stays off the plate around the code', () => {
    const at = placeChip(box, chip, bounds, [], { keep: plate });
    expect(over(at, plate)).toBe(false);
  });

  it('never covers the code or its brackets when text surrounds it', () => {
    const text: R[] = [
      { x: 0, y: 40, w: 300, h: 40 },
      { x: 0, y: 200, w: 300, h: 40 },
      { x: 0, y: 90, w: 90, h: 100 },
      { x: 190, y: 90, w: 110, h: 100 },
    ];
    const at = placeChip(box, chip, bounds, text, { keep: plate });
    expect(over(at, plate)).toBe(false);
  });

  it('moves below when text is above', () => {
    const text = { x: 90, y: 60, w: 200, h: 30 };
    const at = placeChip(box, chip, bounds, [text]);
    expect(at.y).toBeGreaterThan(box.y + box.h);
    expect(over(at, text)).toBe(false);
  });

  it('stays inside the frame it is given, not the stage', () => {
    const frame = { x: 40, y: 40, w: 200, h: 300 };
    const edge = { x: 150, y: 60, w: 80, h: 30 };
    const at = placeChip(edge, chip, frame, [], { inside: true });
    expect(at.x).toBeGreaterThanOrEqual(frame.x);
    expect(at.x + chip.w).toBeLessThanOrEqual(frame.x + frame.w);
    expect(at.y).toBeGreaterThanOrEqual(frame.y);
    expect(at.y + chip.h).toBeLessThanOrEqual(frame.y + frame.h);
  });

  it('a form with no code may use its own blank corner', () => {
    const wall = { x: 0, y: 0, w: 300, h: 400 };
    const none = { x: 40, y: 100, w: 220, h: 80 };
    const at = placeChip(none, chip, bounds, [wall], { inside: true });
    expect(at.x + chip.w).toBeLessThanOrEqual(none.x + none.w);
    expect(at.y).toBeGreaterThanOrEqual(none.y);
  });
});
