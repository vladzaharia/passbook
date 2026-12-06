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
 * A step in view that the person has wandered away from. A click on the step's own control may
 * change the page (a "New" button that opens a full page), so that is not a wrong turn; nor is a
 * step in a place no route owns.
 */
export function wandered(
  step: Pick<LessonStep, 'target' | 'in'>,
  anchor: RouteRef | null,
  here: RouteRef,
  clicked: ReadonlySet<string>,
): boolean {
  if (!anchor || clicked.has(step.target)) return false;
  if (step.in && ROUTE_FREE.includes(step.in)) return false;
  return !onAnchor(anchor, here);
}

/** Where Back goes with no step anchor: the first page the lesson teaches that takes no params. */
export function firstRoute(routes: readonly string[]): RouteRef | null {
  const id = routes.find((r) => !r.includes('$'));
  return id ? { id, params: {} } : null;
}

/** A seek that ran out of time: the person is lost off the lesson's pages, or the control is missing. */
export const seekGaveUp = (
  routes: readonly string[],
  here: RouteRef,
  need: TargetId,
): LessonAction =>
  onLessonRoute(routes, here) ? { type: 'missing', need } : { type: 'route', ok: false };
