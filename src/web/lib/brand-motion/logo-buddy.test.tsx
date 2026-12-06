import { render } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BuddyArt } from '@/web/ui/art/buddy-art.tsx';
import { BrandMark } from '@/web/ui/layout/brand-mark.tsx';
import { BUDDY_IN_MS, LOGO_IN_MS, LOGO_OUT_MS, SNAP_MS, TUCK_MS } from '../brand-timing.ts';
import { playBuddy, playLogo, stopBrandMotion } from './brand-motion.ts';
import { setMotionClock } from './core.ts';
import { ASH_DESKTOP, ASH_SMALL } from './dust.ts';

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

const logo = () => {
  const svg = render(<BrandMark hello />).container.querySelector<SVGSVGElement>('svg.wl-mark');
  if (!svg) throw new Error('no logo');
  return svg;
};
const withWord = () => {
  const { container } = render(
    <>
      <BrandMark hello />
      <span>PassBook</span>
    </>,
  );
  const svg = container.querySelector<SVGSVGElement>('svg.wl-mark');
  const word = container.querySelector<HTMLElement>('span');
  if (!svg || !word) throw new Error('no lockup');
  return { svg, word };
};
const buddy = (mood?: 'happy' | 'flat' | 'sad' | 'curious') => {
  const svg = render(<BuddyArt mood={mood} />).container.querySelector<SVGSVGElement>('svg');
  if (!svg) throw new Error('no buddy');
  return svg;
};
/** Snap loads its own chunk on first use: give the import a real tick before the clock moves. */
const loaded = () => new Promise<void>((r) => setTimeout(r, 0));
const settled = (p: Promise<void>) => {
  let done = false;
  void p.then(() => {
    done = true;
  });
  return () => done;
};
/** The markup without the empty style attributes a reset leaves behind. */
const bare = (svg: SVGSVGElement) => svg.outerHTML.replaceAll(' style=""', '');
const count = (svg: SVGSVGElement) => svg.querySelectorAll('*').length;
/** Steps through a motion, calling `each` at every frame, and returns the frame count. */
const frames = async (ms: number, each: () => void) => {
  let n = 0;
  for (let t = 0; t < ms; t += 25) {
    await advance(25);
    each();
    n++;
  }
  return n;
};

describe('logo motion', () => {
  it('in lasts LOGO_IN_MS (1374) and ends on the rest pose', async () => {
    expect(LOGO_IN_MS).toBe(1374);
    const svg = logo();
    const rest = bare(svg);
    const done = settled(playLogo(svg, 'in'));
    await advance(LOGO_IN_MS - 40);
    expect(done()).toBe(false);
    await advance(80);
    await advance(0);
    expect(done()).toBe(true);
    expect(bare(svg)).toBe(rest);
  });

  it('out lasts LOGO_OUT_MS (954)', async () => {
    expect(LOGO_OUT_MS).toBe(954);
    const svg = logo();
    const done = settled(playLogo(svg, 'out'));
    await advance(LOGO_OUT_MS - 40);
    expect(done()).toBe(false);
    await advance(80);
    expect(done()).toBe(true);
  });

  it.each(['in', 'out'] as const)('%s adds no node at any frame: no particles', async (kind) => {
    const svg = logo();
    const n = count(svg);
    const p = playLogo(svg, kind);
    expect(svg.querySelector('[data-temp],[data-ash]')).toBeNull();
    await frames(1400, () => {
      expect(count(svg)).toBe(n);
      expect(svg.querySelector('[data-temp],[data-ash]')).toBeNull();
    });
    await p;
  });

  it('the word is clipped in after the mark and out before it, then at rest', async () => {
    const { svg, word } = withWord();
    const p = playLogo(svg, 'in', { word });
    await advance(10);
    expect(word.style.clipPath).toContain('inset(');
    await advance(LOGO_IN_MS);
    await p;
    expect(word.style.clipPath).toBe('');
    const q = playLogo(svg, 'out', { word });
    await advance(LOGO_OUT_MS - 10);
    expect(word.style.clipPath).toContain('inset(');
    await advance(20);
    await q;
  });

  it('moves transform, opacity and dashes only', async () => {
    const svg = logo();
    const p = playLogo(svg, 'in');
    const seen = new Set<string>();
    await frames(1400, () => {
      for (const el of [svg, ...svg.querySelectorAll<SVGElement>('*')])
        for (const prop of Array.from(el.style)) seen.add(prop);
    });
    await p;
    const allowed = [
      'transform-box',
      'transform-origin',
      'translate',
      'rotate',
      'scale',
      'opacity',
      'stroke-dasharray',
      'stroke-dashoffset',
      'stroke-opacity',
      // The word comes out from behind the bar by a clip (the design's own), with no layout cost.
      'clip-path',
    ];
    expect([...seen].filter((k) => !allowed.includes(k))).toEqual([]);
  });

  it('removes the runtime origins when it ends', async () => {
    const svg = logo();
    const p = playLogo(svg, 'in');
    expect(svg.querySelector('[data-origin]')).not.toBeNull();
    await advance(LOGO_IN_MS + 50);
    await p;
    expect(svg.querySelector('[data-origin]')).toBeNull();
  });
});

describe('Buddy motion', () => {
  it('Inflate lasts BUDDY_IN_MS (2107) and ends on the rest pose', async () => {
    expect(BUDDY_IN_MS).toBe(2107);
    const svg = buddy('happy');
    const rest = bare(svg);
    const done = settled(playBuddy(svg, 'in'));
    await advance(BUDDY_IN_MS - 40);
    expect(done()).toBe(false);
    await advance(80);
    expect(done()).toBe(true);
    expect(bare(svg)).toBe(rest);
  });

  it('Inflate starts on a neutral face and removes its mouth clone', async () => {
    const svg = buddy('sad');
    const n = count(svg);
    const p = playBuddy(svg, 'in');
    expect(svg.querySelector('[data-neutral]')).not.toBeNull();
    await advance(BUDDY_IN_MS + 50);
    await p;
    expect(svg.querySelector('[data-neutral]')).toBeNull();
    expect(count(svg)).toBe(n);
  });

  it('Inflate reports its first frame through onStart, after the pose is applied', () => {
    const svg = buddy();
    let at = '';
    void playBuddy(svg, 'in', () => {
      at = svg.style.opacity;
    });
    // playBuddy resets first (a promise turn): onStart runs once the first frame is posed.
    return flush().then(() => expect(at).toBe('0'));
  });

  it('Tuck lasts TUCK_MS (280)', async () => {
    const svg = buddy();
    const done = settled(playBuddy(svg, 'tuck'));
    await advance(TUCK_MS - 40);
    expect(done()).toBe(false);
    await advance(80);
    expect(done()).toBe(true);
  });

  it('Snap lasts SNAP_MS (2900), caps its ash and removes it', async () => {
    expect(SNAP_MS).toBe(2900);
    const svg = buddy('happy');
    const n = count(svg);
    const done = settled(playBuddy(svg, 'snap'));
    await loaded();
    await advance(100);
    const ash = svg.querySelectorAll('[data-ash]').length;
    expect(ash).toBeGreaterThan(0);
    expect(ash).toBeLessThanOrEqual(Math.max(ASH_DESKTOP, ASH_SMALL));
    await advance(SNAP_MS - 200);
    expect(done()).toBe(false);
    await advance(200);
    expect(done()).toBe(true);
    expect(svg.querySelectorAll('[data-ash]').length).toBe(0);
    expect(count(svg)).toBe(n);
  });

  it('Snap ash cannot take a pointer or be read, and is removed on stop', async () => {
    const svg = buddy('happy');
    const n = count(svg);
    void playBuddy(svg, 'snap');
    await loaded();
    await advance(100);
    const ash = [...svg.querySelectorAll('[data-ash]')];
    expect(ash.length).toBeGreaterThan(0);
    for (const a of ash) {
      expect(a.getAttribute('aria-hidden')).toBe('true');
      expect(a.getAttribute('pointer-events')).toBe('none');
    }
    stopBrandMotion(svg);
    expect(count(svg)).toBe(n);
  });

  it('Snap ash is the same every time', async () => {
    const run = async () => {
      const svg = buddy('flat');
      const p = playBuddy(svg, 'snap');
      await loaded();
      await advance(10);
      const out = [...svg.querySelectorAll('[data-ash]')].map((a) => a.getAttribute('cx'));
      await advance(SNAP_MS + 50);
      await p;
      return out;
    };
    expect(await run()).toEqual(await run());
  });
});
