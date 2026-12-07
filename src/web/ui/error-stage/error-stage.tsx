import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ErrorSlug } from '@/shared/errors/slugs.ts';
import { mountErrorStage } from './mount-stage.ts';
import { sceneFor } from './scene-map.ts';
import type { StageTheme } from './types.ts';
import './error-stage.css';

const motionQuery = '(prefers-reduced-motion: reduce)';
const darkQuery = '(prefers-color-scheme: dark)';

interface StageEnv {
  theme: StageTheme;
  reduced: boolean;
}

const hasMedia = () => typeof window.matchMedia === 'function';

function readEnv(): StageEnv {
  const set = document.documentElement.dataset.theme;
  const theme: StageTheme =
    set === 'dark' || set === 'light'
      ? set
      : hasMedia() && window.matchMedia(darkQuery).matches
        ? 'dark'
        : 'light';
  return { theme, reduced: !hasMedia() || window.matchMedia(motionQuery).matches };
}

/** The theme on screen and the motion preference, live: <html data-theme>, the OS scheme and the OS motion setting. */
function useStageEnv(): StageEnv {
  const [env, setEnv] = useState(readEnv);
  useEffect(() => {
    const update = () => {
      const next = readEnv();
      setEnv((prev) => (prev.theme === next.theme && prev.reduced === next.reduced ? prev : next));
    };
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const queries = hasMedia()
      ? [window.matchMedia(darkQuery), window.matchMedia(motionQuery)]
      : [];
    for (const q of queries) q.addEventListener('change', update);
    update();
    return () => {
      observer.disconnect();
      for (const q of queries) q.removeEventListener('change', update);
    };
  }, []);
  return env;
}

function Still({ scene, theme }: { scene: string; theme: StageTheme }) {
  const base = `/error-stills/${scene}-${theme}`;
  return (
    <picture className="es-still">
      <source media="(min-width: 900px)" srcSet={`${base}-wide.png`} />
      <source media="(min-width: 520px)" srcSet={`${base}-mid.png`} />
      <img src={`${base}-narrow.png`} alt="" decoding="async" />
    </picture>
  );
}

/**
 * The stage behind the error card: the scene's still at first paint, then the live scene once the
 * card has painted. Reduced motion keeps the still. The stage never takes input and is hidden from
 * assistive technology.
 */
export function ErrorStage({ slug }: { slug: ErrorSlug }) {
  const ref = useRef<HTMLDivElement>(null);
  const scene = sceneFor(slug);
  const { theme, reduced } = useStageEnv();
  const stageRef = useRef<ReturnType<typeof mountErrorStage> | null>(null);
  const left = useRef(false);
  const [gen, setGen] = useState(0);
  // The page going away tucks the live scene out in an overlay; a theme, motion or slug change only rebuilds it.
  // Layout cleanups run before React removes the stage node, so the scene can still be lifted out. A Suspense
  // boundary hiding this tree runs the same cleanup and then the setup again on re-show: that rebuilds the scene.
  useLayoutEffect(() => {
    // Still holding a stage that was lifted out: the tree is back from hiding (StrictMode's replay has none).
    if (left.current && stageRef.current) setGen((g) => g + 1);
    left.current = false;
    return () => {
      left.current = true;
      stageRef.current?.leave();
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: gen only re-runs the mount after a Suspense re-show
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stage = mountErrorStage(el, slug, { theme, reduced });
    stageRef.current = stage;
    return () => {
      stage.destroy();
      if (stageRef.current === stage) stageRef.current = null;
    };
  }, [slug, theme, reduced, gen]);
  return (
    <div ref={ref} className="ec-stage" data-error-stage={slug} aria-hidden="true">
      <Still scene={scene} theme={theme} />
    </div>
  );
}
