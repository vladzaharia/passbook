import type { z } from 'zod';
import type { RouteSchema } from './scan-customer.ts';

type Route = z.infer<typeof RouteSchema>;

/** V4's lit side, in the guest's frame, as the V3 route that points the same way. */
const SIDE_ROUTE = new Map<string, Route>([
  ['left', 'left'],
  ['right', 'right'],
  ['top', 'ahead'],
  ['bottom', 'back'],
]);
export const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const sideRoute = (value: unknown): Route | undefined =>
  typeof value === 'string' ? SIDE_ROUTE.get(value) : undefined;

/** A real V4 document: its style or its layout. A stale `split` key on another style is not V4. */
export const isRetiredV4 = (value: unknown): boolean => {
  const stored = asRecord(value);
  return stored !== null && (stored.style === 'v4' || stored.layout === 'split');
};

/**
 * A saved V4 reads as V3 with the rail, the closest to its lit side: its go side becomes `route`
 * and its desk side `deskRoute`. V3 has no slot for the V4 lane words, so they are dropped. A
 * `route` or `deskRoute` already stored wins. `route` and `routeStyle` are this screen's own
 * lane and apply to every verdict, ahead of the `routes` rules, which only pick a lane per page.
 */
export function migrateRetiredV4(value: unknown): unknown {
  if (!isRetiredV4(value)) return value;
  const { split, ...rest } = value as Record<string, unknown>;
  if (rest.style === 'v4') Object.assign(rest, { style: 'v3' });
  if (rest.layout === 'split') rest.layout = 'arrow-hero';
  if (rest.routeStyle === undefined) rest.routeStyle = 'rail';
  const sides = asRecord(split);
  const go = sideRoute(sides?.go);
  const desk = sideRoute(sides?.desk);
  if (go && rest.route === undefined) rest.route = { arrow: go };
  if (desk && rest.deskRoute === undefined) rest.deskRoute = desk;
  return rest;
}
