import type { Context, Next } from 'hono';
import versions from '../../../docs/api/versions.json' with { type: 'json' };
import { DEFAULT_TIME_ZONE } from '../../shared/time-zone.ts';
import { systemClock } from './clock.ts';
import { ValidationError } from './errors-core.ts';

const aliases: Record<string, string> =
  (versions as { aliases?: Record<string, string> }).aliases ?? {};

/** A version that gates behaviour: older behaviour ends on `sunset` (`YYYY-MM-DD`). */
export interface GatedVersion {
  date: string;
  sunset: string;
}

/** The versions in docs/api/versions.json, oldest first; each gates behaviour. Aliases are not here. */
export const GATED_VERSIONS: readonly GatedVersion[] = versions.versions
  .map((v) => ({ date: v.date, sunset: (v as { sunset: string }).sunset }))
  .sort((a, b) => a.date.localeCompare(b.date));

/** The dated versions, oldest first. */
export const API_VERSIONS: readonly string[] = GATED_VERSIONS.map((g) => g.date);

/** The newest version: `info.version` and the SDKs' default `PassBook-Version`. */
export const NEWEST_VERSION: string = API_VERSIONS.at(-1) ?? '1.0.0';

const dayOf = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-CA', { timeZone: DEFAULT_TIME_ZONE });

const instants = new Map<string, number>();

/** The instant the sunset day ends: midnight at the start of the next day in America/Los_Angeles. */
export function sunsetInstant(sunset: string): number {
  const known = instants.get(sunset);
  if (known !== undefined) return known;
  const next = new Date(Date.parse(`${sunset}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  // Midnight there is 07:00Z in daylight time and 08:00Z otherwise.
  const daylight = Date.parse(`${next}T07:00:00Z`);
  const instant = dayOf(daylight) === next ? daylight : Date.parse(`${next}T08:00:00Z`);
  instants.set(sunset, instant);
  return instant;
}

/** A sunset day ends at the end of that date in America/Los_Angeles, not at UTC midnight. */
export const sunsetPassed = (sunset: string, nowMs: number): boolean =>
  nowMs >= sunsetInstant(sunset);

/**
 * The version a request is served at: the later of what it pins and the floor, the newest gated
 * version whose sunset has passed. Null is the behaviour before the first gated version.
 */
export function effectiveVersion(
  pinned: string | null,
  nowMs: number,
  gated: readonly GatedVersion[] = GATED_VERSIONS,
): string | null {
  const floor = gated.filter((g) => sunsetPassed(g.sunset, nowMs)).at(-1)?.date ?? null;
  if (pinned === null) return floor;
  return floor !== null && floor > pinned ? floor : pinned;
}

/**
 * The gated versions a request served at `effective` has not adopted, and the one whose sunset is
 * first. Empty when the request is on the newest gated version or later.
 */
export function unadopted(
  effective: string | null,
  gated: readonly GatedVersion[] = GATED_VERSIONS,
): GatedVersion[] {
  return gated.filter((g) => effective === null || g.date > effective);
}

/**
 * The `PassBook-Version` a request pins (an alias reads as its target), or null for none (the behaviour before the first dated
 * version). A date that is not listed is refused, so a typo never silently picks the old behaviour.
 */
export function pinnedVersion(c: Context): string | null {
  const raw = c.req.header('passbook-version')?.trim();
  if (!raw) return null;
  // Own keys only: `constructor` or `__proto__` must reach the 422, not resolve to a prototype member.
  if (Object.hasOwn(aliases, raw)) return aliases[raw] ?? null;
  if (!API_VERSIONS.includes(raw))
    throw new ValidationError(
      `Unknown PassBook-Version. Use one of: ${API_VERSIONS.join(', ')}.`,
      [],
      'API_VERSION_UNKNOWN',
    );
  return raw;
}

const nowOf = (c: Context): number =>
  ((c.var as { clock?: typeof systemClock }).clock ?? systemClock).now();

/** The version the request is served at: its pin, raised to the floor once a sunset has passed. */
export const requestVersion = (c: Context): string | null =>
  effectiveVersion(pinnedVersion(c), nowOf(c));

/**
 * Middleware: refuses an unlisted `PassBook-Version` before the route runs, and marks a request
 * served on an older gated version with `Deprecation`, `Sunset` and `Link`. An operation that
 * sets its own `Deprecation` keeps its headers.
 */
export const apiVersionGate = async (c: Context, next: Next): Promise<void> => {
  const effective = effectiveVersion(pinnedVersion(c), nowOf(c));
  await next();
  const first = unadopted(effective).sort((a, b) => a.sunset.localeCompare(b.sunset))[0];
  if (!first || c.res.headers.has('deprecation')) return;
  c.header('Deprecation', `@${Date.parse(`${first.date}T00:00:00Z`) / 1000}`);
  c.header('Sunset', new Date(sunsetInstant(first.sunset)).toUTCString());
  c.header('Link', `</developers/changelog#version-${first.date}>; rel="deprecation"`, {
    append: true,
  });
};

/** True when the request is served at `date` or a later version. */
export const atLeast = (c: Context, date: string): boolean => {
  const v = requestVersion(c);
  return v !== null && v >= date;
};
