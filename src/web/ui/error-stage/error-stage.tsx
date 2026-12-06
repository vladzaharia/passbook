import { useEffect, useRef } from 'react';
import type { ErrorSlug } from '@/shared/errors/slugs.ts';
import { mountErrorStage } from './mount-stage.ts';
import { sceneFor } from './scene-map.ts';
import type { StageTheme } from './types.ts';
import './error-stage.css';

const motionQuery = '(prefers-reduced-motion: reduce)';

function themeNow(): StageTheme {
  const set = document.documentElement.dataset.theme;
  if (set === 'dark' || set === 'light') return set;
  return typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

const reducedNow = () =>
  typeof window.matchMedia !== 'function' || window.matchMedia(motionQuery).matches;

function Still({ scene, theme }: { scene: string; theme: StageTheme }) {
  const base = `/error-stills/${scene}-${theme}`;
  return (
    <picture className="es-still" data-for={theme}>
      <source media="(min-width: 900px)" srcSet={`${base}-wide.png`} />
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
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stage = mountErrorStage(el, slug, { theme: themeNow(), reduced: reducedNow() });
    return () => stage.destroy();
  }, [slug]);
  return (
    <div ref={ref} className="ec-stage" data-error-stage={slug} aria-hidden="true">
      <Still scene={scene} theme="light" />
      <Still scene={scene} theme="dark" />
    </div>
  );
}
