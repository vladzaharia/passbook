import { liveCodeSvgString } from '@/shared/live-code-mark.ts';
import { trustedHtml } from '../trusted-html.ts';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const still = window.matchMedia('(prefers-reduced-motion: reduce)');
const between = (a: number, b: number): number => a + Math.random() * (b - a);

/** Modules pop on their own clocks: 450 ms +-20 %, a random 0.25 to 1 s gap, at most half out at once. Nothing is scheduled while reduced motion is on or the mark is off screen. */
function shimmer(svg: SVGElement, stage: HTMLElement, alive: () => boolean): () => void {
  const mods = [...svg.querySelectorAll<SVGElement>('.lc-m')];
  const cols = (svg.getAttribute('data-beat') ?? '').split(',').filter(Boolean);
  const cap = Math.max(1, Math.floor(mods.length / 2));
  let out = 0;
  let seen = false;
  const running = new Set<SVGElement>();
  const on = (): boolean => alive() && seen && !still.matches;
  const tick = (m: SVGElement): void => {
    if (!on()) return void running.delete(m);
    if (out >= cap) return void setTimeout(() => tick(m), between(250, 1000));
    const dur = Math.round(between(360, 540));
    const rest = m.getAttribute('fill') ?? 'currentColor';
    const c = cols[Math.floor(Math.random() * cols.length)] ?? rest;
    out++;
    setTimeout(() => out--, dur);
    m.animate(
      [
        { transform: 'scale(1)', fill: rest, easing: 'cubic-bezier(.4,0,1,1)' },
        { transform: 'scale(.3)', fill: c, offset: 0.14, easing: 'cubic-bezier(.34,1.56,.64,1)' },
        { transform: 'scale(1.3)', fill: c, offset: 0.5, easing: 'cubic-bezier(.2,0,0,1)' },
        { transform: 'scale(1)', fill: c, offset: 0.75 },
        { transform: 'scale(1)', fill: rest },
      ],
      { duration: dur },
    );
    setTimeout(() => tick(m), dur + between(250, 1000));
  };
  const start = (): void => {
    if (!on()) return;
    for (const m of mods) {
      if (running.has(m)) continue;
      running.add(m);
      setTimeout(() => tick(m), between(250, 1000));
    }
  };
  const io = new IntersectionObserver((es) => {
    seen = es.some((e) => e.isIntersecting);
    start();
  });
  io.observe(stage);
  still.addEventListener('change', start);
  return () => {
    io.disconnect();
    still.removeEventListener('change', start);
  };
}

/** The animated mark: the ring laps on CSS, the modules pop on their own random clocks. */
export function drawLiveCode(stage: HTMLElement): void {
  let gen = 0;
  let dispose = (): void => {};
  const draw = (): void => {
    dispose();
    const mine = ++gen;
    stage.innerHTML = trustedHtml(
      liveCodeSvgString({ size: 168, scheme: dark.matches ? 'dark' : 'light' }),
    );
    const svg = stage.querySelector<SVGElement>('svg');
    if (svg) dispose = shimmer(svg, stage, () => mine === gen && svg.isConnected);
  };
  draw();
  dark.addEventListener('change', draw);
}
