import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PASSBOOK_MARK as M } from '../../../shared/passbook-mark.ts';
import { Pen } from './pdf-kit.ts';
import { renderPdf } from './pdf-render.ts';
import { sheet } from './pdf-render-fixtures.ts';

const credit = vi.hoisted(() => ({
  calls: [] as { pen: unknown; baseline: number; size: number }[],
}));
vi.mock('./pdf-draw-parts.ts', async (orig) => {
  const mod = await orig<typeof import('./pdf-draw-parts.ts')>();
  return {
    ...mod,
    passbookLine: (...a: Parameters<typeof mod.passbookLine>) => {
      credit.calls.push({ pen: a[0], baseline: a[3], size: a[4] ?? 0 });
      return mod.passbookLine(...a);
    },
  };
});

describe('coupon credit', () => {
  afterEach(() => {
    credit.calls.length = 0;
    vi.restoreAllMocks();
  });

  it('clears the baseline of the meta text above it by at least 0.8 mm', async () => {
    const metas: number[] = [];
    const text = Pen.prototype.text as (...x: unknown[]) => number;
    vi.spyOn(Pen.prototype, 'text').mockImplementation(function (this: Pen, ...a) {
      const [, , y, style, align] = a as unknown as [
        string,
        number,
        number,
        Parameters<Pen['baselineOf']>[0],
        string,
      ];
      if (align === 'right') metas.push(this.baselineOf(style, y));
      return text.apply(this, a);
    });
    await renderPdf([sheet('coupon', 'half')], { assets: env.ASSETS });
    const [c] = credit.calls;
    expect(c).toBeDefined();
    expect(metas.length).toBeGreaterThan(0);
    const rise = M.side - M.drop - (M.inkTop * M.side) / M.viewBox;
    const markTop = (c?.baseline ?? 0) - rise * (c?.size ?? 0);
    expect(markTop - (metas[0] ?? 0)).toBeGreaterThanOrEqual(0.8);
  });
});
