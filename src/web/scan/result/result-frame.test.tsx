import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResultFrame, useResultFrameSetting } from './result-frame.tsx';

const frame = (c: HTMLElement) => c.querySelector('.scan-frame');

describe('ResultFrame', () => {
  it('defaults the org setting to on, behind one accessor', () => {
    expect(useResultFrameSetting()).toBe(true);
  });

  it('shows the state colour for the tint, and nothing for none', () => {
    const { container, rerender } = render(<ResultFrame tint="none" />);
    expect(container.firstElementChild).toHaveAttribute('data-tint', 'none');
    expect(frame(container)).not.toHaveAttribute('data-sweep');
    rerender(<ResultFrame tint="red" />);
    expect(container.firstElementChild).toHaveAttribute('data-tint', 'red');
    expect(frame(container)).toHaveAttribute('data-kind', 'red');
    expect(frame(container)).toHaveAttribute('data-sweep');
    rerender(<ResultFrame tint="none" />);
    expect(frame(container)).not.toHaveAttribute('data-sweep');
  });

  it.each(['green', 'amber', 'red', 'slate'] as const)(
    'keeps the %s border and the original camera wash',
    (tint) => {
      const { container } = render(<ResultFrame tint={tint} />);
      expect(frame(container)).toHaveAttribute('data-kind', tint);
      expect(container.querySelector(`.scan-wash[data-kind="${tint}"]`)).not.toBeNull();
      expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    },
  );

  it('keeps the last colour while the frame fades out', () => {
    const { container, rerender } = render(<ResultFrame tint="green" />);
    rerender(<ResultFrame tint="none" />);
    expect(frame(container)).toHaveAttribute('data-kind', 'green');
  });

  it('restarts on a new scan with the frame already up, and not on a rerender', () => {
    const { container, rerender } = render(<ResultFrame tint="green" restartKey="a" />);
    const first = frame(container);
    expect(first).not.toBeNull();
    rerender(<ResultFrame tint="green" restartKey="a" />);
    expect(frame(container)).toBe(first);
    rerender(<ResultFrame tint="green" restartKey="b" />);
    expect(frame(container)).not.toBe(first);
    expect(frame(container)).toHaveAttribute('data-kind', 'green');
  });

  it('omits the frame when the setting is off and keeps a full wash off the scanner', () => {
    const off = render(<ResultFrame tint="green" frame={false} />);
    expect(frame(off.container)).toBeNull();
    expect(off.container.querySelector('.scan-wash[data-kind="green"]')).not.toBeNull();
    const full = render(<ResultFrame tint="green" windowed={false} />);
    expect(frame(full.container)).toBeNull();
    expect(full.container.querySelector('.scan-scrim')).toBeNull();
    expect(full.container.firstElementChild).not.toHaveAttribute('data-windowed');
  });
});

const read = (f: string) =>
  readFileSync(join(process.cwd(), 'src/web/scan/result', f), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );

describe('frame and wash motion rules', () => {
  const css = read('result-frame.css');
  const tokens = readFileSync(join(process.cwd(), 'src/web/scan/ui/scan-tokens.css'), 'utf8');
  const ms = (name: string) => Number(new RegExp(`--${name}: (\\d+)ms`).exec(tokens)?.[1]);

  it('keeps the 10px phone and 12px tablet borders behind the result and bar', () => {
    const shell = read('../ui/scan.css');
    expect(tokens).toMatch(/--w-frame: 10px;[\s\S]*min-width: 640px[\s\S]*--w-frame: 12px;/);
    expect(shell).toMatch(/\.scan-tint \{[^}]*z-index: var\(--scan-z-cam\)/);
    expect(css).toMatch(
      /:has\(> \.scan-input-bar\) \.scan-tint\[data-windowed\] \{\s*clip-path: inset\(0 0 var\(--bar-h\)\)/,
    );
    expect(css).toMatch(
      /\.scan-frame::before \{\s*height: var\(--w-frame\);\s*background: var\(--fc\)/,
    );
    expect(css).toContain('border-inline: var(--w-frame) solid var(--fc)');
  });

  it('draws the top from its centre before running down both sides', () => {
    const motion = css.slice(
      css.indexOf('prefers-reduced-motion: no-preference'),
      css.indexOf('prefers-reduced-motion: reduce'),
    );
    expect(css).toContain('transform-origin: center top');
    expect(motion).toMatch(
      /scan-frame-across[\s\S]*scaleX\(0\)[\s\S]*25%,\s*to \{\s*transform: scaleX\(1\)/,
    );
    expect(motion).toMatch(
      /scan-frame-down \{\s*from,\s*25% \{\s*transform: scaleY\(0\)[\s\S]*scaleY\(1\)/,
    );
    expect(ms('frame-sweep')).toBeLessThan(ms('m-wash-hold'));
  });

  it('fades the frame out over 250-400 ms and keeps its colour while it does', () => {
    expect(ms('frame-out')).toBeGreaterThanOrEqual(250);
    expect(ms('frame-out')).toBeLessThanOrEqual(400);
    expect(css).toMatch(/\.scan-frame \{[^}]*transition: opacity var\(--frame-out\)/);
    // No rule blanks the colour on none, so the last state's colour shows during the fade.
    expect(css).not.toMatch(/data-tint="none"\][^{]*\.scan-frame[^{]*\{[^}]*--[fw]c\s*:/);
  });

  it('holds the wash for --m-wash-hold, then fades it over --m-wash-out', () => {
    expect(css).toMatch(/animation: scan-wash-fade var\(--m-wash-out\)[^;]*var\(--m-wash-hold\)/);
  });

  it('reduced motion keeps the wash static, then clears it, with no fade in', () => {
    const reduced = css.slice(css.indexOf('prefers-reduced-motion: reduce'));
    expect(reduced).toMatch(/scan-wash-clear[^;]*var\(--m-wash-hold\)/);
    expect(reduced).not.toMatch(/from\s*\{|scan-frame-(?:across|down)/);
  });

  it('shows the verdict whole at frame 0 in reduced motion', () => {
    const motion = read('motion.css');
    const reduced = motion.slice(motion.indexOf('prefers-reduced-motion: reduce'));
    expect(reduced).toMatch(/\.scan-result\[data-phase\] \{\s*animation: none;/);
    expect(reduced).not.toMatch(/opacity:\s*0/);
  });

  it('slides only the scanner sheet', () => {
    const motion = read('motion.css');
    expect(motion).toMatch(/\.scan-sheet \.scan-result\[data-phase="rising"\]/);
    expect(motion).not.toMatch(/(^|\n)\s*\.scan-result\[data-phase="rising"\]/);
  });
});
