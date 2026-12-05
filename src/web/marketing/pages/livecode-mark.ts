import { liveCodeSvgString } from '@/shared/live-code-mark.ts';
import { trustedHtml } from '../trusted-html.ts';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const still = window.matchMedia('(prefers-reduced-motion: reduce)');
const between = (a: number, b: number): number => a + Math.random() * (b - a);

/** One module pops on its own clock: 450 ms, a random 0.25 to 1 s gap, at most one out at a time. */
function shimmer(svg: SVGElement, alive: () => boolean): void {
  const mods = [...svg.querySelectorAll<SVGElement>('.lc-m')];
  const cols = (svg.getAttribute('data-beat') ?? '').split(',').filter(Boolean);
  let out = 0;
  const tick = (m: SVGElement): void => {
    if (!alive()) return;
    if (still.matches || out >= 1) return void setTimeout(() => tick(m), between(250, 1000));
    const dur = Math.round(between(360, 540));
    const rest = m.getAttribute('fill') ?? 'currentColor';
    const c = cols[Math.floor(Math.random() * cols.length)] ?? rest;
    out++;
    setTimeout(() => out--, dur * 0.3);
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
  for (const m of mods) setTimeout(() => tick(m), between(250, 1000));
}

/** The animated mark: the ring laps on CSS, the modules pop on their own random clocks. */
export function drawLiveCode(stage: HTMLElement): void {
  let gen = 0;
  const draw = (): void => {
    const mine = ++gen;
    stage.innerHTML = trustedHtml(
      liveCodeSvgString({ size: 168, scheme: dark.matches ? 'dark' : 'light' }),
    );
    const svg = stage.querySelector<SVGElement>('svg');
    if (svg) shimmer(svg, () => mine === gen && svg.isConnected);
  };
  draw();
  dark.addEventListener('change', draw);
}
