import { useEffect, useState } from 'react';
import type { SlotImporters } from '../ui/screen-stage/slot.tsx';
import type { CueOptions, ScreenCue, ScreenKeep } from '../ui/screen-stage/types.ts';
import type { KioskState } from './kiosk/types.ts';

/**
 * Gallery stand-in for the screen stage. SS2's scenes are not on this base (the scene map is empty),
 * so this paints markers where a scene would draw: the Buddy seat, the big help stage, the cue name
 * and each keep-out as a dashed box. It follows the real slot contract (cue, keeps, pause, resume).
 */
const mark = (el: HTMLElement, css: Record<string, string>, text = '') => {
  const d = document.createElement('div');
  for (const [k, v] of Object.entries(css)) d.style.setProperty(k, v);
  d.textContent = text;
  el.appendChild(d);
};

function seatBox(el: HTMLElement) {
  const o = el.getBoundingClientRect();
  const seat = document.querySelector('.kview-buddy-seat')?.getBoundingClientRect();
  if (seat) return { x: seat.left - o.left, y: seat.top - o.top, w: seat.width, h: seat.height };
  const s = Math.min(o.width, o.height) * 0.2;
  return { x: o.width - s * 1.4, y: o.height - s * 1.4, w: s, h: s };
}

function paint(el: HTMLElement, cue: ScreenCue, co: CueOptions, keeps: readonly ScreenKeep[]) {
  el.replaceChildren();
  const o = el.getBoundingClientRect();
  const onway = cue === 'desk' && co.help?.phase === 'onway';
  const b = onway
    ? { x: o.width * 0.1, y: o.height * 0.42, w: o.width * 0.8, h: o.height * 0.4 }
    : seatBox(el);
  const tone = cue === 'sleep' || cue === 'busy' ? '0.35' : '0.9';
  mark(
    el,
    {
      position: 'absolute',
      left: `${b.x}px`,
      top: `${b.y}px`,
      width: `${b.w}px`,
      height: `${b.h}px`,
      'border-radius': '50%',
      background: 'var(--pk-accent, #4f8cff)',
      opacity: tone,
      display: 'grid',
      'place-items': 'center',
      color: '#fff',
      font: '600 14px/1 system-ui',
    },
    `${cue}${co.help ? `:${co.help.phase}` : ''}${onway ? ' (big)' : ''}`,
  );
  for (const k of keeps)
    mark(el, {
      position: 'absolute',
      left: `${k.x}px`,
      top: `${k.y}px`,
      width: `${k.w}px`,
      height: `${k.h}px`,
      border: '2px dashed #d0148c',
      'box-sizing': 'border-box',
    });
}

export const FAKE_STAGE: SlotImporters = {
  stage: async () =>
    ({
      readCap: () => null,
      mountScreenStage: (
        el: HTMLElement,
        o: { keeps?: readonly ScreenKeep[]; onReport?: (r: 'live') => void },
      ) => {
        let keeps = o.keeps ?? [];
        let last: [ScreenCue, CueOptions] = ['rest', {}];
        o.onReport?.('live');
        return {
          cue: (c: ScreenCue, co: CueOptions = {}) => {
            last = [c, co];
            paint(el, c, co, keeps);
          },
          setKeeps: (k: readonly ScreenKeep[]) => {
            keeps = k;
            paint(el, last[0], last[1], keeps);
          },
          pause: () => undefined,
          resume: () => undefined,
          setLevel: () => undefined,
          destroy: () => el.replaceChildren(),
        };
      },
    }) as never,
  load: async () =>
    ({
      loadSurface: async () => ({ scenes: { rest: [] }, apis: {} }),
      classifyLoadFailure: () => 'chunk_failed',
    }) as never,
};

/**
 * Plays states in order, each after its own delay from the one before. The slot starts only on a
 * rest cue, so scene cases begin at the home screen and move to the case once the stand-in has mounted.
 */
export function useSteps(steps: readonly (readonly [KioskState, number])[]): KioskState {
  const [i, set] = useState(0);
  useEffect(() => {
    const next = steps[i + 1];
    if (!next) return;
    const t = setTimeout(() => set(i + 1), next[1]);
    return () => clearTimeout(t);
  }, [i, steps]);
  return (steps[i] ?? steps[0])?.[0] as KioskState;
}
