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
    return {
      kind,
      chip: chip ? rect(chip.getBoundingClientRect()) : null,
      code,
      frame: frame ? rect(frame.getBoundingClientRect()) : null,
    };
  });
}

const hits = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && b.x - pad < a.x + a.w && a.y < b.y + b.h + pad && b.y - pad < a.y + a.h;
const inside = (a: Rect, b: Rect) =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

const hasChromium = existsSync(chromium.executablePath());

describe('the code chip in a real browser', () => {
  it.skipIf(!hasChromium)(
    'never covers the code or its brackets, and stays inside its frame',
    async () => {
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
          [834, 'dark'],
          [1440, 'light'],
          ...(process.env.SHOTS_DIR
            ? ([
                [390, 'dark'],
                [834, 'light'],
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
            if (s.frame) expect(inside(s.chip, s.frame), `${label}: chip outside frame`).toBe(true);
          }
          await page.close();
        }
      } finally {
        await browser.close();
        await server.close();
      }
    },
    120_000,
  );
});
