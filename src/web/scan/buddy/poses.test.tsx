import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Buddy } from '../../ui/art/index.ts';
import { aim, hold, unplugged } from './poses.tsx';
import { sleep, sleepLeft, sleepSeat } from './sleep.tsx';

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
    for (const name of ['point', 'offer', 'jiggle']) {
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
    expect(sleepCss).toContain('[data-k="zz"][data-fit] {\n  translate: none;');
  });
});

/** Bounds of an SVG path (M m h v l c s q, relative or absolute); control points count, so it is conservative. */
const pathBounds = (d: string) => {
  let x = 0;
  let y = 0;
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (px: number, py: number) => {
    xs.push(px);
    ys.push(py);
  };
  for (const [, cmd = '', args = ''] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const rel = cmd === cmd.toLowerCase();
    const k = cmd.toLowerCase();
    const per = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4 }[k] ?? 1;
    for (let i = 0; i < n.length; i += per) {
      const seg = n.slice(i, i + per);
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      if (k === 'h') x = ox + (seg[0] ?? 0);
      else if (k === 'v') y = oy + (seg[0] ?? 0);
      else {
        for (let j = 0; j < seg.length; j += 2) add(ox + (seg[j] ?? 0), oy + (seg[j + 1] ?? 0));
        x = ox + (seg[seg.length - 2] ?? 0);
        y = oy + (seg[seg.length - 1] ?? 0);
      }
      add(x, y);
    }
  }
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

describe('Marquee seat geometry, inside the 96 x 72 box', () => {
  // A margin for the line weight (non-scaling, up to 3 px at 130 px: under 2 units).
  const M = 2;
  const inside = (b: { x0: number; x1: number; y0: number; y1: number }) => {
    expect(b.x0).toBeGreaterThanOrEqual(M);
    expect(b.y0).toBeGreaterThanOrEqual(M);
    expect(b.x1).toBeLessThanOrEqual(96 - M);
    expect(b.y1).toBeLessThanOrEqual(72 - M);
  };

  it('keeps the seat Zs, both sides, in the box with no offset', () => {
    for (const p of [sleepSeat, sleepLeft]) {
      const z = one(p).querySelector('[data-k="zz"]');
      expect(z?.hasAttribute('data-fit')).toBe(true);
      inside(pathBounds(z?.getAttribute('d') ?? ''));
    }
  });

  it('keeps the plug and cord in the box at rest and at the widest jiggle', () => {
    const c = one(unplugged);
    const cord = pathBounds(c.querySelector('[data-k="cord"]')?.getAttribute('d') ?? '');
    inside(cord);
    const pts: [number, number][] = [];
    for (const r of c.querySelectorAll('[data-k="plug"] rect')) {
      const [x = 0, y = 0, w = 0, h = 0] = ['x', 'y', 'width', 'height'].map((a) =>
        Number(r.getAttribute(a)),
      );
      pts.push([x, y], [x + w, y], [x, y + h], [x + w, y + h]);
    }
    for (const e of c.querySelectorAll('[data-k="plug"] ellipse')) {
      const [ex = 0, ey = 0, rx = 0, ry = 0] = ['cx', 'cy', 'rx', 'ry'].map((a) =>
        Number(e.getAttribute(a)),
      );
      pts.push([ex - rx, ey - ry], [ex + rx, ey - ry], [ex - rx, ey + ry], [ex + rx, ey + ry]);
    }
    for (const d of c.querySelectorAll('[data-k="plug"] path')) {
      const b = pathBounds(d.getAttribute('d') ?? '');
      pts.push([b.x0, b.y0], [b.x1, b.y1]);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    for (const deg of [-12, -20, 0]) {
      const t = (deg * Math.PI) / 180;
      const rot = pts.map(([px, py]) => [
        cx + (px - cx) * Math.cos(t) - (py - cy) * Math.sin(t),
        cy + (px - cx) * Math.sin(t) + (py - cy) * Math.cos(t),
      ]);
      inside({
        x0: Math.min(...rot.map((p) => p[0] ?? 0)),
        x1: Math.max(...rot.map((p) => p[0] ?? 0)),
        y0: Math.min(...rot.map((p) => p[1] ?? 0)),
        y1: Math.max(...rot.map((p) => p[1] ?? 0)),
      });
    }
  });
});
