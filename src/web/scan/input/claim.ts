/**
 * Who a read goes to. The door takes every read unless a sheet holds the input: the sign-in,
 * step-up or override sheet claims the `badge` intent, and while it does every source (camera,
 * wedge, Web NFC, native bridge, external reader) delivers to it and never to the door. Acquire is
 * exclusive; the sheet releases on close, on result and on unmount. A read after release is a door
 * scan again (design §2 D5), except for a short quiet window that swallows the same badge read
 * twice (a held card, a double-fired source), so the finished sign-in does not become a door scan.
 * `reset` ends a claim from outside (sign-out, device change, dispose): a claim never outlives its
 * sheet.
 */
import {
  type BadgeRead,
  BadgeReadSchema,
  isPortalCode,
} from '../../../shared/contracts/scan-badges.ts';
import type { ClockPort } from '../machine/ports.ts';
import { normalizeRead } from './normalize.ts';
import type { RawRead } from './types.ts';

export type InputIntent = 'badge';

/** After a release, the same badge read is dropped for this long. */
export const BADGE_QUIET_MS = 1500;

export interface BadgeConsumer {
  /** A read the server can classify. The consumer owns it and must drop it after the result. */
  read(read: BadgeRead): void;
  /** A read that is not a badge here: a lookup row, an own link, a portal code, nothing readable. */
  refused?(): void;
  /** The claim is ending from outside: finish and release. */
  reset?(): void;
}

const LINK_PATH = /^https?:\/\/[^/?#]+\/[pb]\/[^/]/i;
const AIM_PREFIX = /^\][A-Za-z]\d/;

/** An add-to-wallet link (any origin) or a portal code in any case or with a symbology prefix. */
function notABadge(text: string): boolean {
  const t = text.trim();
  return LINK_PATH.test(t) || isPortalCode(t.replace(AIM_PREFIX, '').toUpperCase());
}

/** Only what the badge contract can carry: a code or a tag from a reader. Never a lookup row. */
export function badgeReadOf(raw: RawRead, origins: readonly string[]): BadgeRead | null {
  if (raw.method === 'manual' || raw.passId !== undefined) return null;
  const n = normalizeRead(raw, origins);
  if (n.local) return null;
  if (n.tag?.ndef && notABadge(n.tag.ndef.value)) return null;
  if (n.code !== undefined && notABadge(n.code)) return null;
  const method = raw.method;
  const parsed = BadgeReadSchema.safeParse(
    n.tag ? { tag: n.tag, method: 'nfc' } : { code: n.code, method },
  );
  return parsed.success ? parsed.data : null;
}

/** FNV-1a, in memory only: enough to tell a repeat from a different badge, nothing to replay. */
function fingerprint(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

export function createInputClaims(deps: {
  origins: readonly string[];
  clock: Pick<ClockPort, 'setTimeout' | 'clearTimeout'>;
  ids: { id(): string };
}) {
  let holder: { intent: InputIntent; consumer: BadgeConsumer } | null = null;
  // The salt is per acquire and lives only with the claim and its quiet window.
  let quiet: { timer: unknown; print: number; salt: string } | null = null;
  const endQuiet = () => {
    if (quiet) deps.clock.clearTimeout(quiet.timer);
    quiet = null;
  };
  const printOf = (read: BadgeRead, salt: string) => fingerprint(salt + JSON.stringify(read));
  let last: number | null = null;
  const reset = (): void => {
    const to = holder?.consumer;
    holder = null;
    last = null;
    to?.reset?.();
  };
  return {
    /** The release function, or null when another sheet already holds the input. */
    acquire(intent: InputIntent, consumer: BadgeConsumer): (() => void) | null {
      if (holder) return null;
      endQuiet();
      last = null;
      const mySalt = deps.ids.id();
      const mine = { intent, consumer };
      holder = mine;
      const wrapped: BadgeConsumer = {
        ...consumer,
        read(read) {
          last = printOf(read, mySalt);
          consumer.read(read);
        },
      };
      mine.consumer = wrapped;
      return () => {
        if (holder !== mine) return;
        holder = null;
        const print = last;
        last = null;
        if (print === null) return;
        endQuiet();
        quiet = {
          print,
          salt: mySalt,
          timer: deps.clock.setTimeout(() => {
            quiet = null;
          }, BADGE_QUIET_MS),
        };
      };
    },
    held: (): boolean => holder !== null,
    /**
     * Ends a held claim from outside. The quiet window stays: a sign-in that just succeeded and
     * changed the staff id must not turn the repeat read into a door scan. A sheet reopened while
     * the old consumer finishes keeps its new claim.
     */
    reset,
    /** Ends everything, quiet window included. */
    dispose(): void {
      reset();
      endQuiet();
    },
    /** True when a sheet took the read, or the quiet window ate a repeat; the door must not see it. */
    route(raw: RawRead): boolean {
      const to = holder?.consumer;
      if (!to) {
        if (!quiet) return false;
        const read = badgeReadOf(raw, deps.origins);
        return read !== null && printOf(read, quiet.salt) === quiet.print;
      }
      const read = badgeReadOf(raw, deps.origins);
      if (read) to.read(read);
      else to.refused?.();
      return true;
    },
  };
}

export type InputClaims = ReturnType<typeof createInputClaims>;
