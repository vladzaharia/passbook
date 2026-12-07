import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Buddy } from '../../ui/art/index.ts';
import { aim, hold, unplugged } from './poses.tsx';
import { sleep, sleepLeft } from './sleep.tsx';

const css = readFileSync(join(__dirname, 'poses.css'), 'utf8');
const sleepCss = readFileSync(join(__dirname, 'sleep.css'), 'utf8');
const keyframes = [...css.matchAll(/@keyframes [\s\S]*?\n\}\n/g)].join('');
const outside = css
  .replace(/@keyframes [\s\S]*?\n\}\n/g, '')
  .replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*$/, '');

const one = (props: Parameters<typeof Buddy>[0]) =>
  render(<Buddy {...props} size="lg" immediate />).container;

describe('Marquee poses', () => {
  it('aims at the reader in four directions with one pose', () => {
    for (const to of ['top', 'bottom', 'left', 'right'] as const) {
      const el = one(aim(to)).querySelector('.wl-buddy');
      expect(el?.getAttribute('data-pose')).toBe('aim');
      expect(el?.getAttribute('data-aim')).toBe(to);
      expect(css).toContain(`.wl-buddy[data-aim="${to}"] {`);
      expect(css).toContain(`.wl-buddy[data-pose="aim"][data-aim="${to}"] [data-look]`);
    }
  });

  it('holds its pass up beside its face, the fan pass hidden', () => {
    const c = one(hold);
    expect(c.querySelector('svg')?.getAttribute('data-card')).toBe('in');
    expect(c.querySelector('[data-k="hold"] .c2')).not.toBeNull();
    expect(c.querySelectorAll('[data-k="hold"] ellipse.o')).toHaveLength(2);
  });

  it('holds its own plug, the cord trailing off the edge', () => {
    const c = one(unplugged);
    expect(c.querySelector('.wl-buddy')?.getAttribute('data-pose')).toBe('unplugged');
    expect(c.querySelector('[data-k="plug"] rect.o')).not.toBeNull();
    expect(c.querySelector('[data-k="cord"]')).not.toBeNull();
  });

  it('paints the end pose statically and beats only inside no-preference, under 480 ms', () => {
    expect(outside).not.toMatch(/animation/);
    for (const name of ['point', 'present', 'jiggle']) {
      expect(keyframes).toContain(`@keyframes wl-b-${name} {`);
    }
    // Only a middle stop: every beat starts and ends on the pose.
    expect(keyframes).not.toMatch(/\b(from|to|0%|100%)\s*\{/);
    expect(keyframes).not.toMatch(/\b(top|left|width|height|margin|opacity: 0)\b/);
    for (const [, ms] of css.matchAll(/animation: wl-b-\w+ (\d+)ms/g)) {
      expect(Number(ms)).toBeLessThanOrEqual(480);
    }
    expect([aim('left').beat, hold.beat, unplugged.beat]).toEqual(['point', 'present', 'jiggle']);
  });

  it('keeps the pass and the plug above the lower third, for a cut-off bottom edge', () => {
    for (const el of [
      ...one(hold).querySelectorAll('[data-k="hold"] rect, [data-k="hold"] ellipse'),
      ...one(unplugged).querySelectorAll('[data-k="plug"] rect, [data-k="plug"] ellipse'),
    ]) {
      const top = Number(el.getAttribute('y') ?? el.getAttribute('cy'));
      const h = Number(el.getAttribute('height') ?? el.getAttribute('ry'));
      expect(top + h).toBeLessThan(48);
    }
  });

  it('loads with the scanner beats', () => {
    expect(readFileSync(join(__dirname, 'beats.css'), 'utf8')).toContain('poses.css');
  });
});

describe('sleep, Zs to the left', () => {
  it('keeps the pose and moves only the Zs', () => {
    const z = one(sleepLeft).querySelector('[data-k="zz"]');
    expect(z?.getAttribute('data-side')).toBe('l');
    expect(one(sleep).querySelector('[data-k="zz"]')?.hasAttribute('data-side')).toBe(false);
    expect(sleepLeft.pose).toBe('sleep');
    expect(sleepCss).toContain('[data-k="zz"][data-side="l"] {\n  translate: -9px -7px;');
  });
});
