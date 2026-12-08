import { type RefObject, useEffect, useState } from 'react';
import type { StageTheme } from '../../../ui/scene-rig/types.ts';
import { padKeep, QR_MARGIN } from '../scene-cue.ts';
import type { ScreenKeep } from '../stage-types.ts';

/** The top edge no animated prop crosses (status bars, bezels). */
export const HEAD_KEEP_PX = 64;
const HOTSPOT = 96;

export interface SceneKeeps {
  keeps: ScreenKeep[];
  /** The handoff QR box plus 24 px, or null when no code shows. */
  qr: ScreenKeep | null;
}

const NONE: SceneKeeps = { keeps: [], qr: null };

function box(el: Element, origin: DOMRect): Omit<ScreenKeep, 'kind'> {
  const r = el.getBoundingClientRect();
  return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
}

function measure(shift: HTMLElement): SceneKeeps {
  const o = shift.getBoundingClientRect();
  const keeps: ScreenKeep[] = [{ kind: 'head', x: 0, y: 0, w: o.width, h: HEAD_KEEP_PX }];
  const hot = shift.closest('.kiosk')?.querySelector('[data-testid="kiosk-staff-hotspot"]');
  keeps.push({
    kind: 'staff',
    ...(hot ? box(hot, o) : { x: -o.left, y: -o.top, w: HOTSPOT, h: HOTSPOT }),
  });
  // The words: the help scene's big stage grows into the room under them.
  const words = shift.querySelector('[data-keep="words"]');
  if (words) keeps.push({ kind: 'words', ...box(words, o) });
  for (const el of shift.querySelectorAll('[data-keep="actions"]'))
    keeps.push(padKeep('actions', box(el, o), QR_MARGIN));
  const code = shift.querySelector('[data-keep="code"]');
  const qr = code ? padKeep('code', box(code, o), QR_MARGIN) : null;
  if (qr) keeps.push(qr);
  return { keeps, qr };
}

/**
 * Keep-out rectangles for the scene layer: top edge, staff hotspot, the Cancel row and the handoff
 * QR, each with its margin. Measured two frames after a change (never in the commit that paints the
 * card) and again on resize.
 */
export function useSceneKeeps(
  shift: RefObject<HTMLElement | null>,
  on: boolean,
  key: string,
): SceneKeeps {
  const [out, setOut] = useState<SceneKeeps>(NONE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key stands for the screen that was committed
  useEffect(() => {
    const el = shift.current;
    if (!on || !el) return;
    const run = () => {
      const next = measure(el);
      setOut((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(run);
    });
    window.addEventListener('resize', run);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('resize', run);
    };
  }, [shift, on, key]);
  return on ? out : NONE;
}

/** The page theme as the stage wants it: the root's `data-theme`, else the system scheme. */
export function sceneTheme(): StageTheme {
  const t = document.documentElement.dataset.theme;
  if (t === 'dark' || t === 'light') return t;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}
