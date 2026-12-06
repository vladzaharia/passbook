import { liveCodeSvgString } from '@/shared/live-code-mark.ts';
import { liveCodeMotion } from '@/web/lib/live-code-motion.ts';
import { trustedHtml } from '../trusted-html.ts';

const dark = window.matchMedia('(prefers-color-scheme: dark)');

/** The animated mark: the ring laps on CSS, the modules pop on the shared holder motion. */
export function drawLiveCode(stage: HTMLElement): void {
  let dispose = (): void => {};
  const draw = (): void => {
    dispose();
    stage.innerHTML = trustedHtml(
      liveCodeSvgString({ size: 168, scheme: dark.matches ? 'dark' : 'light' }),
    );
    const svg = stage.querySelector<SVGElement>('svg');
    if (svg) dispose = liveCodeMotion().attach(svg).dispose;
  };
  draw();
  dark.addEventListener('change', draw);
}
