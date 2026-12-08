import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { StageTheme } from '../scene-rig/types.ts';
import type { ScreenSceneImporters } from './load.ts';
import type { ScreenStage } from './stage-options.ts';
import type * as T from './types.ts';
import './slot.css';

// The slot ships in the page chunk, so it imports nothing of the stage at load: these mirror
// budget.ts (PRELOAD_IDLE_TIMEOUT_MS, PRELOAD_FALLBACK_MS, the thick-stroke rule); slot.test.tsx checks.
export const SLOT_BUDGET = {
  idleTimeout: 10_000,
  fallback: 3000,
  artUnits: 72,
  line: 1.25,
  floor: 1.5,
};

/** The stage's two chunks; tests pass spies. `scenes` reaches `loadSurface`. */
export interface SlotImporters {
  stage: () => Promise<typeof import('./mount-screen.ts')>;
  load: () => Promise<typeof import('./load.ts')>;
  scenes?: ScreenSceneImporters;
}

const slotImporters: SlotImporters = {
  stage: () => import('./mount-screen.ts'),
  load: () => import('./load.ts'),
};

export interface ScreenStageSlotProps {
  surface: T.ScreenSurface;
  /** `effectiveScenes(...)`: `off` never loads anything. */
  level: T.LiveLevel | 'off';
  cue: T.ScreenCue;
  cueOptions?: T.CueOptions;
  theme: StageTheme;
  reduced: boolean;
  keeps?: readonly T.ScreenKeep[];
  bare?: boolean;
  seed?: number;
  /** The frame guard's storage key; wins over `revision`. Without either the frame guard is off. */
  guard?: string;
  /** A settings or content revision: the stage derives the key as `guardKey(build, revision)`, `build` being its own chunk. Ignored when `guard` is set. */
  revision?: string | number;
  onReport?: (report: T.StageReport) => void;
  importers?: SlotImporters;
  /** The still layer, shown until a live scene mounts and whenever the stage falls back. */
  children?: ReactNode;
}

const idleWait = () =>
  new Promise<void>((done) => {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(() => done(), { timeout: SLOT_BUDGET.idleTimeout });
    else setTimeout(done, SLOT_BUDGET.fallback);
  });

const lowEnd = () =>
  (navigator.hardwareConcurrency || 8) <= 2 ||
  ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 1;

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Storage blocked (private mode, policy): the guard keeps no cap, which only costs a retry.
    return null;
  }
}

/** Runs `fn` two frames on, after the commit's own paint. Returns the cancel. */
function twoFrames(fn: () => void): () => void {
  let id = requestAnimationFrame(() => {
    id = requestAnimationFrame(fn);
  });
  return () => cancelAnimationFrame(id);
}

/** Outline width in CSS px for art `artH` px tall: u = artH/72, line max(1.5 device px, 1.25u). */
export const slotStroke = (artH: number, dpr: number) =>
  Math.max(SLOT_BUDGET.floor / (dpr || 1), (SLOT_BUDGET.line * artH) / SLOT_BUDGET.artUnits);

/**
 * The only lazy boundary for screen scenes: a pointer-free, hidden layer behind the screen's own
 * words. Nothing loads until the first rest cue, off a busy cue, on an idle callback; `off`,
 * reduced motion, a low-end device or no network keep the still. The verdict never waits on it.
 */
export function ScreenStageSlot(p: ScreenStageSlotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const stage = useRef<ScreenStage | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const live = p.level !== 'off' && !p.reduced;
  const [begun, setBegun] = useState(false);
  if (!begun && live && p.cue === 'rest') setBegun(true);
  const go = begun && live;
  const quiet: T.StageReport | null = p.level === 'off' ? 'off' : p.reduced ? 'still' : null;
  // `id` tells equal cues apart; keeps are not a cue (they go through setKeeps).
  const cueKey = JSON.stringify([p.cue, p.cueOptions ?? null], (k, v) =>
    k === 'keeps' ? undefined : v,
  );
  const keepsKey = JSON.stringify(p.keeps ?? null);
  const waiters = useRef<(() => void)[]>([]);

  useEffect(() => {
    if (p.cue !== 'busy') for (const w of waiters.current.splice(0)) w();
  }, [p.cue]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const size = () => {
      const h = el.getBoundingClientRect().height;
      el.style.setProperty('--art-h', `${h}px`);
      el.style.setProperty('--sw', `${slotStroke(h, window.devicePixelRatio)}px`);
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current;
    const report = (r: T.StageReport) => latest.current.onReport?.(r);
    if (!go || !el) {
      if (quiet) report(quiet);
      return;
    }
    if (lowEnd() || navigator.onLine === false) return report('still');
    const imp = p.importers ?? slotImporters;
    let cancelled = false;
    let made: ScreenStage | null = null;
    // No chunk is fetched while the screen is busy: every preload step waits for the busy cue to end.
    const calm = () =>
      latest.current.cue === 'busy'
        ? new Promise<void>((done) => waiters.current.push(done))
        : Promise.resolve();
    const quietWait = async () => {
      await calm();
      await idleWait();
      await calm();
    };
    void (async () => {
      let load: Awaited<ReturnType<SlotImporters['load']>> | null = null;
      try {
        await quietWait();
        if (cancelled) return;
        const [mod, l] = await Promise.all([imp.stage(), imp.load()]);
        load = l;
        const store = localStore();
        const key =
          p.guard ?? (p.revision === undefined ? undefined : mod.stageGuardKey(p.revision));
        const cap = key ? mod.readCap(store, key) : null;
        if (cancelled) return;
        if (cap === 'off') return report('still');
        const loaded = await load.loadSurface(p.surface, imp.scenes, quietWait);
        if (cancelled) return;
        const now = latest.current;
        made = mod.mountScreenStage(el, {
          surface: p.surface,
          scenes: loaded.scenes,
          apis: loaded.apis,
          level: cap === 'idle' || now.level !== 'lively' ? 'idle' : 'lively',
          theme: p.theme,
          reduced: false,
          seed: p.seed,
          bare: p.bare,
          keeps: now.keeps,
          ...(key ? { guard: { key, storage: store } } : {}),
          onReport: report,
          stroke: () => slotStroke(el.getBoundingClientRect().height, window.devicePixelRatio),
        });
        stage.current = made;
        made.cue(now.cue, now.cueOptions);
      } catch (err) {
        if (cancelled) return;
        const code = load ? load.classifyLoadFailure(err) : 'chunk_failed';
        // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the stable code
        console.error(`screen_stage.${code}`, { surface: p.surface });
        report('still');
      }
    })();
    return () => {
      cancelled = true;
      made?.destroy();
      if (stage.current === made) stage.current = null;
    };
  }, [go, quiet, p.surface, p.theme, p.guard, p.revision, p.bare, p.seed, p.importers]);

  // The words paint first: the scene holds still through the commit and takes the cue two frames on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cueKey stands for cue and cueOptions
  useLayoutEffect(() => {
    stage.current?.pause();
  }, [cueKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: cueKey stands for cue and cueOptions
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    return twoFrames(() => {
      s.cue(latest.current.cue, latest.current.cueOptions);
      s.resume();
    });
  }, [cueKey]);

  useEffect(() => {
    if (p.level !== 'off') stage.current?.setLevel(p.level);
  }, [p.level]);

  // Keeps re-lay the scene out: never in the commit (a discrete event flushes effects before paint).
  // biome-ignore lint/correctness/useExhaustiveDependencies: keepsKey stands for keeps
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    return twoFrames(() => s.setKeeps(latest.current.keeps ?? []));
  }, [keepsKey]);

  return (
    <div ref={ref} className="screen-stage-slot" data-screen-stage={p.surface} aria-hidden="true">
      {p.children}
    </div>
  );
}
