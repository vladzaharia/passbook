import { type RefObject, useEffect, useState } from 'react';
import type { StageTheme } from '../../../ui/scene-rig/types.ts';
import { padKeep, QR_MARGIN } from '../scene-cue.ts';
import type { ScreenKeep } from '../stage-types.ts';

/** The top edge no animated prop crosses (status bars, bezels). */
export const HEAD_KEEP_PX = 64;
const HOTSPOT = 96;
/** The stage element's side inset in kiosk-scene.css; keeps are measured from its box. */
const STAGE_INSET_X = 24;

export interface SceneKeeps {
  keeps: ScreenKeep[];
  /** The handoff QR box plus 24 px, or null when no code shows. */
  qr: ScreenKeep | null;
}

const NONE: SceneKeeps = { keeps: [], qr: null };

function box(el: Element, origin: { left: number; top: number }): Omit<ScreenKeep, 'kind'> {
  const r = el.getBoundingClientRect();
  return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
}

function measure(shift: HTMLElement): SceneKeeps {
  const r = shift.getBoundingClientRect();
  // Landscape attract: the scene takes the box the Works here strip holds (left column, under the finder).
  const art = shift.querySelector('[data-keep="art"]')?.getBoundingClientRect();
  const own = art && art.width < r.width * 0.75 && art.height > 0 ? art : null;
  const inset = own
    ? { l: own.left - r.left, t: own.top - r.top, r: r.right - own.right, b: r.bottom - own.bottom }
    : { l: STAGE_INSET_X, t: 0, r: STAGE_INSET_X, b: 0 };
  for (const [k, v] of [
    ['left', inset.l],
    ['top', inset.t],
    ['right', inset.r],
  ] as const) {
    if (own) shift.style.setProperty(`--stage-${k}`, `${Math.round(v)}px`);
    else shift.style.removeProperty(`--stage-${k}`);
  }
  const o = { left: r.left + inset.l, top: r.top + inset.t, width: r.width - inset.l - inset.r };
  const keeps: ScreenKeep[] = [{ kind: 'head', x: 0, y: -inset.t, w: o.width, h: HEAD_KEEP_PX }];
  const hot = shift.closest('.kiosk')?.querySelector('[data-testid="kiosk-staff-hotspot"]');
  keeps.push({
    kind: 'staff',
    ...(hot ? box(hot, o) : { x: -o.left, y: -o.top, w: HOTSPOT, h: HOTSPOT }),
  });
  // The words: the help scene's big stage grows into the room under them.
  const words = shift.querySelector('[data-keep="words"]');
  if (words) keeps.push({ kind: 'words', ...box(words, o) });
  // A bottom action row: the stage box ends 24 px above it, so the scene's floor, its size and help's big stage fit the room between.
  // A side column (landscape attract) stays a keep.
  let top = Number.POSITIVE_INFINITY;
  for (const el of shift.querySelectorAll('[data-keep="actions"]')) {
    const a = el.getBoundingClientRect();
    if (a.top > r.top + r.height / 2 && a.height < r.height / 4)
      top = Math.min(top, a.top - QR_MARGIN);
    else keeps.push(padKeep('actions', box(el, o), QR_MARGIN));
  }
  if (own) shift.style.setProperty('--stage-bottom', `${Math.max(0, Math.round(inset.b))}px`);
  else if (Number.isFinite(top))
    shift.style.setProperty('--stage-bottom', `${Math.max(16, Math.round(r.bottom - top))}px`);
  else shift.style.removeProperty('--stage-bottom');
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
    // The card settles after its first frames (fonts, the finder): measure again when a kept box changes size.
    const watch =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            cancelAnimationFrame(id);
            id = requestAnimationFrame(run);
          })
        : null;
    for (const k of el.querySelectorAll('[data-keep]')) watch?.observe(k);
    return () => {
      cancelAnimationFrame(id);
      watch?.disconnect();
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
