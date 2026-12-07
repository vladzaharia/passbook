import type { ErrorSlug } from '@/shared/errors/slugs.ts';
import { loadScene, type SceneImporters } from './load.ts';
import { type SceneSlug, sceneFor } from './scene-map.ts';
import type { SceneHandle, StageTheme } from './types.ts';

export interface StageOptions {
  theme: StageTheme;
  reduced: boolean;
  seed?: number;
  /** Runs `fn` once the card has painted and returns a cancel; two animation frames by default. */
  afterPaint?: (fn: () => void) => () => void;
  importers?: SceneImporters;
  now?: () => number;
  raf?: (fn: (now: number) => void) => number;
  caf?: (id: number) => void;
}

/** Why a scene did not start: the chunk did not arrive, it did not register, or it threw while building. */
export type StageFailure = 'chunk_failed' | 'not_registered' | 'mount_failed';

export function classifyLoadFailure(err: unknown): StageFailure {
  return err instanceof Error && err.message.endsWith('did not register')
    ? 'not_registered'
    : 'chunk_failed';
}

const twoFrames = (fn: () => void) => {
  let second = 0;
  const first = requestAnimationFrame(() => {
    second = requestAnimationFrame(fn);
  });
  return () => {
    cancelAnimationFrame(first);
    cancelAnimationFrame(second);
  };
};

/**
 * Starts the scene for `slug` in the stage mount after the card has painted. Under reduced motion
 * nothing loads and the still stays. A scene that fails to load or build leaves the still and
 * logs a code; the page is never affected. `destroy` leaves no frame, timer or listener behind.
 */
export function mountErrorStage(
  stageEl: HTMLElement,
  slug: ErrorSlug,
  options: StageOptions,
): { destroy(): void; leave(): void } {
  if (options.reduced) return { destroy() {}, leave() {} };
  const scene: SceneSlug = sceneFor(slug);
  let dead = false;
  let handle: SceneHandle | null = null;
  const cancel = (options.afterPaint ?? twoFrames)(() => {
    loadScene(scene, options.importers).then(
      (api) => {
        if (dead) return;
        try {
          handle = api.mount(stageEl, {
            theme: options.theme,
            reduced: false,
            seed: options.seed ?? 7,
            cardEl: stageEl.parentElement?.querySelector('.ec') ?? null,
            ...(options.now ? { now: options.now } : {}),
            ...(options.raf ? { raf: options.raf } : {}),
            ...(options.caf ? { caf: options.caf } : {}),
          });
          stageEl.dataset.live = '';
        } catch (err) {
          // The rig tears itself down on a throw; sweep anything it left so the still shows.
          for (const root of stageEl.querySelectorAll(':scope > .es')) root.remove();
          delete stageEl.dataset.live;
          // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
          console.error('error_stage.mount_failed', { scene, message: String(err) });
        }
      },
      (err: unknown) => {
        // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
        console.error(`error_stage.${classifyLoadFailure(err)}`, { scene });
      },
    );
  });
  return {
    destroy() {
      dead = true;
      cancel();
      handle?.destroy();
      handle = null;
      delete stageEl.dataset.live;
    },
    /**
     * The page is going away: the live scene moves into a fixed overlay on <body>, tucks for 280 ms and
     * is removed, while the next page renders at once. Without a live scene it is just `destroy`.
     * Call before the stage node leaves the DOM; the overlay and its handle are gone when it ends.
     */
    leave() {
      const live = handle;
      const root = stageEl.querySelector(':scope > .es');
      if (dead || !live?.leave || !root) return this.destroy();
      dead = true;
      cancel();
      handle = null;
      const ghost = document.createElement('div');
      ghost.className = 'ec-stage ec-stage-leaving';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.append(root);
      document.body.append(ghost);
      delete stageEl.dataset.live;
      const end = () => {
        live.destroy();
        ghost.remove();
      };
      try {
        live.leave(end);
      } catch {
        end();
      }
    },
  };
}
