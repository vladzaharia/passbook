/**
 * Who a read goes to. The door takes every read unless a sheet holds the input: the sign-in,
 * step-up or override sheet claims the `badge` intent, and while it does every source (camera,
 * wedge, Web NFC, native bridge, external reader) delivers to it and never to the door. Acquire is
 * exclusive; the sheet releases on close, on result and on unmount. A read after release is a door
 * scan again (design §2 D5).
 */
import { type BadgeRead, BadgeReadSchema } from '../../../shared/contracts/scan-badges.ts';
import { normalizeRead } from './normalize.ts';
import type { RawRead } from './types.ts';

export type InputIntent = 'badge';

export interface BadgeConsumer {
  /** A read the server can classify. The consumer owns it and must drop it after the result. */
  read(read: BadgeRead): void;
  /** A read that is not a badge here: a lookup row, an own link, a portal code, nothing readable. */
  refused?(): void;
}

/** Only what the badge contract can carry: a code or a tag from a reader. Never a lookup row. */
export function badgeReadOf(raw: RawRead, origins: readonly string[]): BadgeRead | null {
  if (raw.method === 'manual' || raw.passId !== undefined) return null;
  const n = normalizeRead(raw, origins);
  if (n.local) return null;
  const method = raw.method;
  const parsed = BadgeReadSchema.safeParse(
    n.tag ? { tag: n.tag, method: 'nfc' } : { code: n.code, method },
  );
  return parsed.success ? parsed.data : null;
}

export function createInputClaims(deps: { origins: readonly string[] }) {
  let holder: { intent: InputIntent; consumer: BadgeConsumer } | null = null;
  return {
    /** The release function, or null when another sheet already holds the input. */
    acquire(intent: InputIntent, consumer: BadgeConsumer): (() => void) | null {
      if (holder) return null;
      const mine = { intent, consumer };
      holder = mine;
      return () => {
        if (holder === mine) holder = null;
      };
    },
    held: (): boolean => holder !== null,
    /** True when a sheet took the read; the door must then not see it. */
    route(raw: RawRead): boolean {
      const to = holder?.consumer;
      if (!to) return false;
      const read = badgeReadOf(raw, deps.origins);
      if (read) to.read(read);
      else to.refused?.();
      return true;
    },
  };
}

export type InputClaims = ReturnType<typeof createInputClaims>;
