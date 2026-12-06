import type { LessonStep, StepPlace, TargetId } from '../../../shared/tours/lesson-types.ts';
import type { LessonAction, RouteRef } from './machine.ts';

/** Where the person is, as one comparable string: the route id and its params. */
export const routeKey = (r: RouteRef) =>
  `${r.id}?${JSON.stringify(Object.entries(r.params).sort(([a], [b]) => a.localeCompare(b)))}`;

const trim = (id: string) => (id.length > 1 ? id.replace(/\/+$/, '') : id);

/** Places a route change cannot undo: a control outside the app, or a kit overlay not tied to a page. */
const ROUTE_FREE: readonly StepPlace[] = ['outside', 'overlay'];

/** Whether `here` is the route the step was found on: the same id, and every param it had. */
export function onAnchor(anchor: RouteRef, here: RouteRef): boolean {
  return (
    trim(anchor.id) === trim(here.id) &&
    Object.entries(anchor.params).every(([k, v]) => here.params[k] === v)
  );
}

/**
 * Whether the person is on a page the lesson teaches (`routes`, matched on the route id or a parent
 * of it). A lesson that lists none teaches no page in particular, so every page counts.
 */
export function onLessonRoute(routes: readonly string[], here: RouteRef): boolean {
  if (routes.length === 0) return true;
  const id = trim(here.id);
  return routes.some((r) => id === trim(r) || id.startsWith(`${trim(r)}/`));
}

/**
 * A step in view that the person has wandered away from: they are on none of the pages the step
 * was seen on (`anchors`; the page a click on the step's own control led to counts as one). A step
 * in a place no route owns never wanders.
 */
export function wandered(
  step: Pick<LessonStep, 'in'>,
  anchors: ReadonlyArray<RouteRef | null>,
  here: RouteRef,
): boolean {
  const seen = anchors.filter((a): a is RouteRef => a !== null);
  if (seen.length === 0 || (step.in && ROUTE_FREE.includes(step.in))) return false;
  return !seen.some((a) => onAnchor(a, here));
}

/**
 * The page a click on the step's own control led to, kept as part of the step: only the first move
 * after the click is excused, so wandering on from there is still a wrong turn.
 */
export function afterClick(
  anchor: RouteRef | null,
  led: RouteRef | null,
  here: RouteRef,
  clicked: boolean,
): RouteRef | null {
  return led ?? (clicked && anchor && !onAnchor(anchor, here) ? here : null);
}

/**
 * Where Back goes with no step anchor: the first page the lesson teaches, with its `$params` filled
 * from the current page and the current org (most Console pages sit under `$orgId`). A page that
 * still lacks a param is skipped.
 */
export function firstRoute(
  routes: readonly string[],
  here: RouteRef,
  orgId?: string,
): RouteRef | null {
  for (const id of routes) {
    const params: Record<string, string> = {};
    const names = [...id.matchAll(/\$(\w+)/g)].map((m) => m[1] as string);
    for (const n of names) {
      const v = here.params[n] ?? (n === 'orgId' ? orgId : undefined);
      if (v !== undefined) params[n] = v;
    }
    if (names.every((n) => n in params)) return { id, params };
  }
  return null;
}

/** A seek that ran out of time: the person is lost off the lesson's pages, or the control is missing. */
export const seekGaveUp = (
  routes: readonly string[],
  here: RouteRef,
  need: TargetId,
): LessonAction =>
  onLessonRoute(routes, here) ? { type: 'missing', need } : { type: 'route', ok: false };
