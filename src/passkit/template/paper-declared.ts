/** What the template itself says about its times and check-in, for the ticket's start, end and one-use line. */
import type { PassJson, Personalization, TemplateManifest } from '../types.ts';
import { styleOf } from '../wallets/view-fields.ts';
import { isUtcClock, paperZoneOf } from './paper-format.ts';
import { ISO } from './paper-kinds-base.ts';

type Manifest = Pick<TemplateManifest, 'behaviors' | 'scan'>;
export const plain = (v: unknown): string | undefined =>
  typeof v === 'string' || typeof v === 'number' ? String(v).trim() || undefined : undefined;

/** Every check-in action admits once: only then does the print say "once". */
export function checkInOnce(manifest: Manifest): boolean {
  const actions = (
    (manifest.scan as { actions?: { kind?: string; repeat?: string }[] } | undefined)?.actions ?? []
  ).filter((a) => a.kind === 'check_in');
  return actions.length > 0 && actions.every((a) => a.repeat === 'once');
}

const START_INPUTS = ['startsAt', 'departsAt', 'checkIn'];
/** Inputs that are a validity, never a start: they print as "Use by" and the range. */
const VALIDITY_INPUTS = new Set(['validFrom', 'validUntil', 'validTo', 'expires', 'collectBy']);
const END_INPUTS = ['endsAt', 'checkOut'];

/**
 * The start and end the author's inputs name. Arrival is left out (it is in another zone) and so
 * is `validUntil`, which paper prints as the validity. A `relevance-window` start input covers other names,
 * unless it names a validity input.
 */
export function declaredTimes(manifest: Manifest, personalization: Personalization) {
  const window = manifest.behaviors?.find((b) => b.use === 'relevance-window')?.config as
    | { start?: unknown }
    | undefined;
  const read = (names: (string | unknown)[]) => {
    for (const n of names) {
      const v =
        typeof n === 'string' && !VALIDITY_INPUTS.has(n) ? plain(personalization[n]) : undefined;
      if (v && ISO.test(v)) return v;
    }
    return undefined;
  };
  return { start: read([...START_INPUTS, window?.start]), end: read(END_INPUTS) };
}

/**
 * The zone times print in. A named zone (the template's zone input) wins; a time written in UTC
 * with a clock reads in the org's zone; otherwise every time keeps its own offset.
 */
export function printZone(
  times: { start?: string | undefined; end?: string | undefined; doors?: string | undefined },
  validity: (string | undefined)[],
  named: string | undefined,
  orgZone: string | null | undefined,
): { zone?: string; zoneNamed: boolean } {
  const event = times.start ?? times.end ?? times.doors;
  const ref = event ?? validity.find(Boolean);
  const own = paperZoneOf(ref, named);
  if (named && own === named) return { zone: own, zoneNamed: true };
  if (orgZone && isUtcClock(ref) && paperZoneOf(undefined, orgZone) === orgZone)
    return { zone: orgZone, zoneNamed: true };
  return { ...(own ? { zone: own } : {}), zoneNamed: false };
}

const FIELD_GROUPS = [
  'headerFields',
  'primaryFields',
  'secondaryFields',
  'auxiliaryFields',
  'backFields',
  'footerFields',
];

/** Values of fields the pass declares date-only (a date style, no time style). The day is the one the value is written in, whatever its time or offset. */
export function dateOnlyValues(passJson: PassJson): Set<string> {
  const out = new Set<string>();
  const timed = new Set<string>();
  const block = (passJson as unknown as Record<string, unknown>)[styleOf(passJson) ?? ''];
  if (!block || typeof block !== 'object') return out;
  for (const group of FIELD_GROUPS) {
    const list = (block as Record<string, unknown>)[group];
    if (!Array.isArray(list)) continue;
    for (const f of list as Record<string, unknown>[]) {
      if (typeof f.value !== 'string') continue;
      if (f.dateStyle && f.dateStyle !== 'PKDateStyleNone' && f.timeStyle === 'PKDateStyleNone')
        out.add(f.value);
      else if (f.timeStyle && f.timeStyle !== 'PKDateStyleNone') timed.add(f.value);
    }
  }
  // An instant another field shows a time for (an event's date and time boxes) is still an instant.
  for (const v of timed) out.delete(v);
  return out;
}
