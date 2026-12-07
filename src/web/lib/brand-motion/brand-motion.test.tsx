import { act, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BRAND_IDS, BRAND_MARKS } from '@/generated/brand-marks.ts';
import { BrandMark } from '@/web/ui/brand-mark.tsx';
import { MotionBrandMark } from '@/web/ui/brand-mark-motion.tsx';
import { playBrandMotion, SIGNATURES, stopBrandMotion } from './brand-motion.ts';
import { setMotionClock } from './core.ts';

// A virtual clock: time moves only when a test advances it.
let now = 0;
let queued: Array<() => void> = [];
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const advance = async (ms: number) => {
  now += ms;
  const q = queued;
  queued = [];
  for (const cb of q) cb();
  await flush();
};

// jsdom has no SVG geometry: a 30 unit stroke along y = 12 and a 20 unit box.
const geometry = {
  getTotalLength: () => 30,
  getPointAtLength: (l: number) => ({ x: 3 + l * 0.6, y: 12 }),
  getBBox: () => ({ x: 2, y: 2, width: 20, height: 20 }),
};
const proto = SVGElement.prototype as unknown as Record<string, unknown>;
beforeAll(() => {
  setMotionClock({ now: () => now, frame: (cb) => void queued.push(cb) });
  Object.assign(proto, geometry);
});
afterAll(() => {
  setMotionClock();
  for (const k of Object.keys(geometry)) delete proto[k];
});

const mount = (id: (typeof BRAND_IDS)[number], mono = false) => {
  const svg = render(<BrandMark brand={BRAND_MARKS[id]} mono={mono} />).container.querySelector(
    'svg',
  );
  if (!svg) throw new Error(`no svg for ${id}`);
  return svg;
};
const styles = (svg: SVGSVGElement) =>
  [svg, ...svg.querySelectorAll('*')].map((el) => el.getAttribute('style') ?? '');
const opacities = (svg: SVGSVGElement) =>
  [...svg.querySelectorAll<SVGElement>('*')]
    .filter((el) => !el.hasAttribute('data-temp'))
    .map((el) => el.style.opacity)
    .filter(Boolean);

/** Starts a motion and reports whether it has settled. */
const start = (p: Promise<void>) => {
  let settled = false;
  void p.then(() => {
    settled = true;
  });
  return () => settled;
};

const MOVES = ['transform-box', 'transform-origin', 'translate', 'rotate', 'scale', 'opacity'];
const DASHES = ['stroke-dasharray', 'stroke-dashoffset'];
const LENGTH: Record<string, number> = {
  livecode: 460,
  truetag: 470,
  tag: 460,
  passprint: 460,
  badgein: 440,
  greenlight: 460,
  autoup: 440,
  montage: 460,
  marquee: 450,
  lobby: 430,
  rehearsal: 480,
  askbuddy: 320,
};

describe('signatures', () => {
  it('gives every brand but QuadCode a signature', () => {
    expect(Object.keys(SIGNATURES).sort()).toEqual(
      BRAND_IDS.filter((id) => id !== 'quadcode').sort(),
    );
  });

  it.each(Object.keys(LENGTH))('%s: rest at frame 0, moved at mid, rest at the end', async (id) => {
    const svg = mount(id as (typeof BRAND_IDS)[number]);
    const rest = styles(svg);
    const bodyKids = document.body.childElementCount;
    const set = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
    const T = LENGTH[id] ?? 0;
    const done = start(playBrandMotion(svg, id, 'signature'));

    // frame 0: written inline but still looking at rest
    expect(styles(svg)).not.toEqual(rest);
    // Greenlight's on starts from its off pose by design.
    if (id !== 'greenlight')
      for (const o of opacities(svg)) expect(Number(o), `${id} opacity at 0`).toBeCloseTo(1, 2);

    await advance(T / 2);
    const mid = styles(svg);
    expect(mid).not.toEqual(rest);
    expect(done()).toBe(false);

    await advance(T / 2 - 1);
    expect(done(), `${id} ends by ${T} ms`).toBe(false);
    await advance(1);
    expect(done()).toBe(true);
    expect(styles(svg)).toEqual(rest);
    expect(svg.querySelector('[data-temp]')).toBeNull();
    expect(document.body.childElementCount, 'no dust or particles').toBe(bodyKids);

    // transform, opacity and dash only; a dasharray is set once, never tweened
    const props = set.mock.calls.filter(([, v]) => v !== '').map(([p]) => p);
    for (const p of props) expect([...MOVES, ...DASHES, 'stroke'], `${id} sets ${p}`).toContain(p);
    const arrays = set.mock.calls.filter(([p]) => p === 'stroke-dasharray').length;
    expect(arrays).toBeLessThanOrEqual(4);
    expect(T).toBeLessThanOrEqual(480);
    set.mockRestore();
  });

  it('rests a form that lacks the parts', async () => {
    const svg = mount('lobby', true);
    const rest = styles(svg);
    const done = start(playBrandMotion(svg, 'lobby', 'signature'));
    await flush();
    expect(done()).toBe(true);
    expect(styles(svg)).toEqual(rest);
  });

  it('plays nothing for QuadCode', async () => {
    const svg = mount('quadcode');
    const rest = styles(svg);
    const done = start(playBrandMotion(svg, 'quadcode', 'signature'));
    await flush();
    expect(done()).toBe(true);
    expect(styles(svg)).toEqual(rest);
  });
});

describe('in and out', () => {
  it.each(BRAND_IDS.filter((id) => id !== 'askbuddy'))(
    '%s draws in and ends at rest',
    async (id) => {
      const svg = mount(id);
      const rest = styles(svg);
      const done = start(playBrandMotion(svg, id, 'in'));
      // frame 0: every stroke hidden or every part transparent
      const hidden = [...svg.querySelectorAll<SVGElement>('*')].filter(
        (el) => el.style.strokeOpacity === '0' || el.style.opacity === '0',
      );
      expect(hidden.length, `${id} hidden at 0`).toBeGreaterThan(0);
      await advance(300);
      expect(styles(svg)).not.toEqual(rest);
      await advance(300);
      expect(done()).toBe(true);
      expect(styles(svg)).toEqual(rest);
      expect(svg.hasAttribute('data-pb')).toBe(false);
    },
  );

  it.each(['retract', 'trace-off'] as const)('leaves by %s and stays gone', async (style) => {
    const svg = mount('passprint');
    const done = start(playBrandMotion(svg, 'passprint', 'out', style));
    await advance(200);
    expect(done()).toBe(false);
    await advance(200);
    expect(done()).toBe(true);
    expect(svg.getAttribute('data-pb')).toBe('gone');
    const strokes = [...svg.querySelectorAll<SVGElement>('[style*="stroke-opacity"]')];
    for (const el of strokes) expect(el.style.strokeOpacity).toBe('0');
  });

  it('inflates Ask Buddy without drawing a line, then tucks it away', async () => {
    const svg = mount('askbuddy');
    const rest = styles(svg);
    const set = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
    const done = start(playBrandMotion(svg, 'askbuddy', 'in'));
    expect(Number(svg.style.opacity)).toBe(0);
    await advance(580);
    expect(styles(svg)).not.toEqual(rest);
    await advance(580);
    expect(done()).toBe(true);
    expect(styles(svg)).toEqual(rest);
    expect(set.mock.calls.some(([p]) => DASHES.includes(p))).toBe(false);
    set.mockRestore();

    const out = start(playBrandMotion(svg, 'askbuddy', 'out'));
    await advance(280);
    expect(out()).toBe(true);
    expect(Number(svg.style.opacity)).toBe(0);
  });

  it('turns Greenlight off in 420 ms: rays first, then lamp and core, ending dimmed', async () => {
    const svg = mount('greenlight');
    const part = (p: string) => svg.querySelector<SVGElement>(`[data-gl=${p}]`) as SVGElement;
    const done = start(playBrandMotion(svg, 'greenlight', 'out'));
    await advance(100);
    expect(Number(part('ray3').style.opacity)).toBeLessThan(1);
    expect(Number(part('lamp').style.opacity)).toBe(1);
    await advance(319);
    expect(done()).toBe(false);
    await advance(1);
    expect(done()).toBe(true);
    expect(Number(part('lamp').style.opacity)).toBeCloseTo(0.35, 2);
    expect(Number(part('ray1').style.opacity)).toBe(0);
    stopBrandMotion(svg);
    expect(part('ray1').style.opacity).toBe('');
  });

  it('rejects an unknown kind', async () => {
    const svg = mount('tag');
    await expect(playBrandMotion(svg, 'tag', 'spin' as 'in')).rejects.toThrow(/no motion/);
  });
});

describe('the frame loop', () => {
  it('rests a mark cancelled mid-run and plays the next motion to its end', async () => {
    const svg = mount('marquee');
    const rest = styles(svg);
    const first = start(playBrandMotion(svg, 'marquee', 'signature'));
    await advance(200);
    stopBrandMotion(svg);
    expect(styles(svg)).toEqual(rest);
    const next = start(playBrandMotion(svg, 'marquee', 'signature'));
    await advance(450);
    expect(next()).toBe(true);
    expect(first()).toBe(false);
    expect(styles(svg)).toEqual(rest);
  });

  it('goes on with a swapped clock', async () => {
    const svg = mount('lobby');
    const done = start(playBrandMotion(svg, 'lobby', 'signature'));
    await advance(200);
    setMotionClock({ now: () => now, frame: (cb) => void queued.push(cb) });
    await advance(230);
    expect(done()).toBe(true);
  });

  it('plays an in once under StrictMode and ends at rest', async () => {
    const end = vi.fn();
    const { container } = render(
      <StrictMode>
        <MotionBrandMark brand={BRAND_MARKS.passprint} motion="in" onMotionEnd={end} />
      </StrictMode>,
    );
    const svg = container.querySelector('svg') as SVGSVGElement;
    const host = container.firstElementChild as HTMLElement;
    const rest = styles(mount('passprint'));
    await act(async () => {
      for (let i = 0; i < 20 && host.getAttribute('data-brand-motion') !== 'playing'; i++)
        await new Promise((r) => setTimeout(r, 0));
    });
    for (let i = 0; i < 4; i++) await act(() => advance(200));
    expect(end).toHaveBeenCalledOnce();
    expect(host.hasAttribute('data-brand-motion')).toBe(false);
    expect(styles(svg)).toEqual(rest);
  });
});
