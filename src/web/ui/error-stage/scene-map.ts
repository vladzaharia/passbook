import type { ErrorSlug } from '@/shared/errors/slugs.ts';

/** The twelve slugs that have a scene of their own (assets/error-scenes/scenes/<slug>.js). */
export const SCENE_SLUGS = [
  'not-found',
  'sign-in',
  'not-allowed',
  'our-fault',
  'not-built',
  'bad-gateway',
  'back-soon',
  'gateway-timeout',
  'too-many',
  'offline',
  'gone',
  'stale-app',
] as const satisfies readonly ErrorSlug[];

export type SceneSlug = (typeof SCENE_SLUGS)[number];

/** The eleven slugs without a scene borrow the closest one. */
const BORROWED: Record<Exclude<ErrorSlug, SceneSlug>, SceneSlug> = {
  'bad-request': 'not-found',
  'wrong-method': 'not-allowed',
  timeout: 'gateway-timeout',
  conflict: 'too-many',
  'too-large': 'too-many',
  invalid: 'not-found',
  'unavailable-legal': 'gone',
  maintenance: 'back-soon',
  'session-expired': 'sign-in',
  'old-browser': 'stale-app',
  unknown: 'our-fault',
};

const OWN = new Set<string>(SCENE_SLUGS);

export function sceneFor(slug: ErrorSlug): SceneSlug {
  return OWN.has(slug) ? (slug as SceneSlug) : BORROWED[slug as keyof typeof BORROWED];
}
