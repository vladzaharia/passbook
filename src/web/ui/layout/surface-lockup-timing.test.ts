import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FROM_BARE_MS, IN_MS, OUT_MS, TO_BARE_MS } from './surface-lockup.tsx';

// The CSS carries the durations; the component's timers must match them.
const css = readFileSync(resolve(__dirname, 'wordmark.css'), 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(selector);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};

describe('surface lockup timing', () => {
  it('a switch is 240 out, 431 in', () => {
    expect([OUT_MS, IN_MS]).toEqual([240, 431]);
    expect(rule('.wl-lk[data-motion="out"] .wl-lk-word > span')).toContain(
      'var(--wl-lk-out, 240ms)',
    );
    expect(rule('.wl-lk[data-motion="in"] .wl-lk-word > span')).toContain('var(--wl-lk-in, 431ms)');
  });

  it('to bare is 360: the word back 240, the bar retracts 120 after it', () => {
    expect(TO_BARE_MS).toBe(360);
    expect(rule('.wl-lk[data-motion="tobare"] .wl-lk-word > span')).toContain('240ms');
    expect(rule('.wl-lk[data-motion="tobare"] .wl-lk-bar')).toContain('wl-lk-grow 120ms');
    expect(rule('.wl-lk[data-motion="tobare"] .wl-lk-bar')).toContain('240ms reverse');
  });

  it('from bare is 591: the bar 240, the word 462 from 129', () => {
    expect(FROM_BARE_MS).toBe(591);
    expect(129 + 462).toBe(FROM_BARE_MS);
    expect(rule('.wl-lk[data-motion="frombare"] .wl-lk-bar')).toContain('wl-lk-grow 240ms');
    expect(rule('.wl-lk[data-motion="frombare"] .wl-lk-word > span')).toContain('462ms');
    expect(rule('.wl-lk[data-motion="frombare"] .wl-lk-word > span')).toContain('129ms');
  });

  it('under reduced motion both bare moves fade over 150 ms', () => {
    expect(rule('.wl-lk[data-motion="tobare"] :is(.wl-lk-bar, .wl-lk-word)')).toContain('150ms');
    expect(rule('.wl-lk[data-motion="frombare"] :is(.wl-lk-bar, .wl-lk-word)')).toContain('150ms');
  });
});
