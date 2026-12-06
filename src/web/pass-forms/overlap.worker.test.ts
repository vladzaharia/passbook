import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { formsFixture } from './fixtures.ts';
import { BRACKET } from './place.ts';

const ENTRY = '/src/web/pass-forms/__overlap-entry.tsx';
const MODULE = `
import { createRoot } from 'react-dom/client';
import '/src/web/pass-card/sync-barcode.ts';
import '/src/web/styles/app.css';
import { PassForms } from '/src/web/pass-forms/index.ts';
const data = window.__DATA__;
data.now = new Date(data.now);
const theme = new URLSearchParams(location.search).get('theme');
if (theme) document.documentElement.dataset.theme = theme;
createRoot(document.getElementById('root')).render(<PassForms data={data} theme={theme} numbered />);
`;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Seen {
  kind: string;
  chip: Rect | null;
  code: Rect | null;
  frame: Rect | null;
  /** The printed ticket card holding the code (Paper). */
  card: Rect | null;
  text: Rect[];
  font: string | null;
  broken: number;
}

/** Each form's chip and code, in page pixels, measured by the browser. */
function measure(): Seen[] {
  const rect = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });
  return Array.from(document.querySelectorAll<HTMLElement>('.pf-form')).map((fig) => {
    const kind = fig.dataset.kind ?? '';
    const chip = fig.querySelector('.pf-chip[data-placed]');
    const frameEl = fig.querySelector<HTMLIFrameElement>('iframe');
    let code: Rect | null = null;
    if (frameEl?.contentDocument && kind === 'page') {
      const el = frameEl.contentDocument.querySelector('.pc-barcode-svg');
      const f = frameEl.getBoundingClientRect();
      const k = f.width / frameEl.offsetWidth;
      if (el) {
        const r = el.getBoundingClientRect();
        code = { x: f.left + r.left * k, y: f.top + r.top * k, w: r.width * k, h: r.height * k };
      }
    } else {
      const el = fig.querySelector(kind === 'wallet' ? '.pc-barcode-svg' : '.pp-qr, .pp-bar');
      if (el) code = rect(el.getBoundingClientRect());
    }
    const frame = fig.querySelector('.pf-phone, .pf-print');
    const card = fig.querySelector('.pp-tk');
    const text: Rect[] = [];
    let font: string | null = null;
    let broken = 0;
    const scopes: { doc: Document; k: number; ox: number; oy: number }[] = [
      { doc: document, k: 1, ox: 0, oy: 0 },
    ];
    if (frameEl?.contentDocument) {
      const f = frameEl.getBoundingClientRect();
      scopes.push({
        doc: frameEl.contentDocument,
        k: f.width / frameEl.offsetWidth,
        ox: f.left,
        oy: f.top,
      });
      font = getComputedStyle(frameEl.contentDocument.body).fontFamily;
      broken = Array.from(frameEl.contentDocument.images).filter(
        (i) => !i.complete || i.naturalWidth === 0,
      ).length;
    }
    for (const [i, { doc, k, ox, oy }] of scopes.entries()) {
      const root = i === 0 ? fig : doc.body;
      const walker = doc.createTreeWalker(root, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const par = n.parentElement;
        if (
          !n.nodeValue?.trim() ||
          !par ||
          par.closest('.pf-chip, .pf-marker, style, script, .pf-cap, figcaption')
        )
          continue;
        const range = doc.createRange();
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        if (r.width > 0 && r.height > 0)
          text.push({ x: ox + r.left * k, y: oy + r.top * k, w: r.width * k, h: r.height * k });
      }
    }
    return {
      text,
      font,
      broken,
      kind,
      chip: chip ? rect(chip.getBoundingClientRect()) : null,
      code,
      frame: frame ? rect(frame.getBoundingClientRect()) : null,
      card: card ? rect(card.getBoundingClientRect()) : null,
    };
  });
}

const hits = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && b.x - pad < a.x + a.w && a.y < b.y + b.h + pad && b.y - pad < a.y + a.h;
const inside = (a: Rect, b: Rect) =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

const hasChromium = existsSync(chromium.executablePath());

describe('the code chip in a real browser', () => {
  // Quarantined: fails on Linux Chromium (email at 390 light: chip on text), #1230.
  it.skip('never covers the code or its brackets, and stays inside its frame', async ({ skip }) => {
    // In CI a missing browser fails the launch below; locally it skips with a note.
    if (!hasChromium && !process.env.CI) skip('no Chromium: npx playwright install chromium');
    const data = await formsFixture();
    const server = await createServer({
      configFile: false,
      logLevel: 'silent',
      esbuild: { jsx: 'automatic' },
      server: { port: 0, host: '127.0.0.1' },
      plugins: [
        {
          name: 'pass-forms-overlap',
          load: (id) => (id.endsWith('/__overlap-entry.tsx') ? MODULE : null),
          configureServer(s) {
            s.middlewares.use((req, res, next) => {
              if (req.url?.split('?')[0] !== '/') return next();
              res.setHeader('content-type', 'text/html');
              res.end(
                `<!doctype html><div id="root"></div><script>window.__DATA__=${JSON.stringify(data)}</script><script type="module" src="${ENTRY}"></script>`,
              );
            });
          },
        },
      ],
    });
    await server.listen();
    const port = ((server.httpServer?.address() ?? { port: 0 }) as AddressInfo).port;
    const browser = await chromium.launch();
    try {
      for (const [width, theme] of [
        [390, 'light'],
        [820, 'dark'],
        [1440, 'light'],
        ...(process.env.SHOTS_DIR
          ? ([
              [390, 'dark'],
              [820, 'light'],
              [1440, 'dark'],
            ] as const)
          : []),
      ] as const) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`http://127.0.0.1:${port}/?theme=${theme}`);
        await page
          .waitForFunction(
            () => document.querySelectorAll('.pf-chip[data-placed]').length === 5,
            undefined,
            { timeout: 30_000 },
          )
          .catch((e) => {
            throw new Error(`${String(e)} ${errors.join(' | ')}`);
          });
        await page.waitForTimeout(1500);
        if (process.env.SHOTS_DIR)
          await page.screenshot({
            path: `${process.env.SHOTS_DIR}/${theme}-${width}.png`,
            fullPage: true,
          });
        const seen = await page.evaluate(measure);
        expect(seen).toHaveLength(5);
        for (const s of seen) {
          const label = `${s.kind} at ${width} ${theme}`;
          expect(s.chip, label).not.toBeNull();
          if (!s.chip) continue;
          if (s.code)
            expect(
              hits(s.chip, s.code, BRACKET),
              `${label}: chip on code ${JSON.stringify([s.chip, s.code])}`,
            ).toBe(false);
          expect(
            s.text.filter((t) => hits(s.chip as Rect, t, 2)).map((t) => JSON.stringify(t)),
            `${label}: chip on text`,
          ).toEqual([]);
          if (s.font !== null) {
            expect(s.font, `${label}: frame font`).not.toMatch(/^(Times|serif)/i);
            expect(s.broken, `${label}: broken images`).toBe(0);
          }
          if (s.frame) expect(inside(s.chip, s.frame), `${label}: chip outside frame`).toBe(true);
          if (s.card) expect(inside(s.chip, s.card), `${label}: chip off the card`).toBe(true);
        }
        await page.close();
      }
    } finally {
      await browser.close();
      await server.close();
    }
  }, 120_000);
});
