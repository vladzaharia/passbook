import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveCodeMark } from '../../web/ui/live-code-mark.tsx';
import { liveCodeLockupHtml, liveCodeMarkHtml, liveCodePillHtml } from './live-code-mark.tsx';

describe('live-code SSR markup', () => {
  it('is the kit markup', () => {
    expect(liveCodeMarkHtml({ size: 12, tone: 'mono' })).toBe(
      renderToStaticMarkup(createElement(LiveCodeMark, { size: 12, tone: 'mono' })),
    );
  });
  it('outlines the word in the lockup and the pill', () => {
    for (const html of [liveCodeLockupHtml(), liveCodePillHtml({ scheme: 'dark' })]) {
      expect(html).not.toContain('<text');
      expect(html).toMatch(/<path[^>]* d="M/);
      expect(html).toContain('lc-ring');
    }
  });
  it('draws the sealed state: closed ring, still squares, no check', () => {
    const html = liveCodeMarkHtml({ state: 'sealed' });
    expect(html).toContain('lc-sealed');
    expect(html).toContain('lc-closed');
    expect(html).not.toContain('lc-check');
    expect(html).toBe(renderToStaticMarkup(createElement(LiveCodeMark, { state: 'sealed' })));
  });
});
