import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiveCodeMark } from '../../web/ui/live-code-mark.tsx';
import { liveCodeLockupHtml, liveCodeMarkHtml, liveCodePillHtml } from './live-code-mark.tsx';

describe('live-code SSR markup', () => {
  it('is the kit markup', () => {
    expect(liveCodeMarkHtml({ size: 12, tone: 'mono' })).toBe(
      renderToStaticMarkup(<LiveCodeMark size={12} tone="mono" />),
    );
  });
  it('outlines the word in the lockup and the pill', () => {
    for (const html of [liveCodeLockupHtml(), liveCodePillHtml({ scheme: 'dark' })]) {
      expect(html).not.toContain('<text');
      expect(html).toContain('<path d="M');
    }
  });
});
