/**
 * The device's copy of the session's offline list: hashes with a status and a state, no names.
 * It is downloaded whole, then topped up by what changed. A failed download leaves the old list.
 */
import type { z } from 'zod';
import type { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import type { CredentialCache } from './credential-cache.ts';
import type { KeyValue } from './wipe.ts';

type Page = z.infer<typeof ScanRosterSchema>;

/** `day` marks an `in` that holds for one venue day; `inDay` is the day it was marked. */
export type RosterEntry = Pick<Page['entries'][number], 'status' | 'state' | 'day'> & {
  inDay?: string;
  /** The other hashes of the same pass: admitting one admits all. */
  sib?: string[];
  /** The keyed tag of the pass's QuadCode: the entry is also reachable at `QUAD_KEY + q`. */
  q?: string;
  /** The kinds the server refuses for this entry. Anything but a list of known kinds is refused offline. */
  refuse?: unknown;
};

/** A row a typed QuadCode finds: it points at the pass's own entries, so status and state live in one place. A 6-hex tag is shared by about one pass in 1,500, so it can point at several. */
export interface QuadPointer {
  vias: string[];
}

export const QUAD_ROW = 'q:';
export const QUAD_KEY = 'quadKey';
const QUAD_TAG_LENGTH = 6;

const fromBase64Url = (text: string): Uint8Array => {
  const padded = text
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

/** The device's key as a non-extractable HMAC key: the bytes are not kept anywhere once imported. */
export const importQuadKey = (wire: string): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    'raw',
    fromBase64Url(wire) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

/** HMAC(K_dev, canonical Q), 6 hex: what the list holds as `q`. */
export async function quadTag(key: CryptoKey, quad: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(quad)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, QUAD_TAG_LENGTH);
}

/** A listed pass found by its QuadCode; `via` is the hash of its entry. Several hits are listed but not told apart: `vias` holds them all and the entry reads as active and not in. */
export type QuadFound = RosterEntry & { via: string; vias: string[] };

/** The window of the last download, with the server's signature of it, which `batch` echoes. */
export interface RosterMeta {
  asOf: number;
  validUntil: number;
  sig: string;
  /** The session and config revision the list was cut for; another one makes it stale at once. */
  scopeKey: string;
  /** When the whole list was last downloaded; deltas in between are topped up. */
  fullAt: number;
}

export interface RosterApi {
  roster(cursor: string | undefined, since: number | undefined): Promise<Page>;
}

/** A full download this often, so a change a delta missed does not outlive it. */
export const FULL_EVERY_MS = 10 * 60 * 1000;
/** A delta reaches back this far before the last download's `asOf`. */
const OVERLAP_MS = 60 * 1000;
const META = 'roster';

export interface RosterStore {
  meta(): Promise<RosterMeta | null>;
  /** The entry of the first hash that is on the list. */
  find(hashes: readonly string[]): Promise<RosterEntry | null>;
  /** The entry a typed QuadCode (canonical, 8 characters) is listed as; null when it is not, or no key is held. */
  findQuad(quad: string): Promise<QuadFound | null>;
  /** The door let this hash in: the next read of it is a repeat. */
  markIn(hash: string, day: string): Promise<void>;
  refresh(
    api: RosterApi,
    now: number,
    scopeKey: string,
    dayOf: (t: number) => string,
  ): Promise<void>;
}

export function createRosterStore(
  rows: KeyValue<RosterEntry | QuadPointer>,
  meta: KeyValue<RosterMeta>,
  /** Holds the QuadCode key. Its collection is wiped with the rest on sign-out and unpair. A kiosk passes none. */
  keys?: KeyValue<CryptoKey>,
  credentials?: CredentialCache,
): RosterStore {
  const entry = async (h: string) => (await rows.get(h)) as RosterEntry | undefined;
  return {
    meta: async () => (await meta.get(META)) ?? null,
    async find(hashes) {
      for (const h of hashes) {
        const found = await entry(h);
        if (found) return found;
      }
      return null;
    },
    async findQuad(quad) {
      const key = await keys?.get(QUAD_KEY);
      if (!key) return null;
      const pointer = (await rows.get(QUAD_ROW + (await quadTag(key, quad)))) as
        | QuadPointer
        | undefined;
      const hits: { via: string; found: RosterEntry }[] = [];
      for (const via of pointer?.vias ?? []) {
        const found = await entry(via);
        if (found) hits.push({ via, found });
      }
      const [first] = hits;
      if (!first) return null;
      const vias = hits.map((h) => h.via);
      if (hits.length === 1) return { ...first.found, via: first.via, vias };
      // Listed, but which pass is not known offline: the door checks the pass itself.
      const active = hits.some((h) => h.found.status === 'active');
      return {
        status: active ? 'active' : first.found.status,
        state: null,
        via: first.via,
        vias,
      };
    },
    async markIn(hash, day) {
      const found = await entry(hash);
      if (!found) return;
      for (const h of [hash, ...(found.sib ?? [])]) {
        const e = await entry(h);
        if (e) await rows.set(h, { ...e, state: 'in', inDay: day });
      }
    },
    async refresh(api, now, scopeKey, dayOf) {
      const before = await meta.get(META);
      // Another epoch: the old key goes now, whether or not the new list arrives.
      if (before && before.scopeKey !== scopeKey) await keys?.remove(QUAD_KEY);
      const delta =
        before !== undefined && before.scopeKey === scopeKey && now - before.fullAt < FULL_EVERY_MS;
      const since = delta ? Math.max(0, before.asOf - OVERLAP_MS) : undefined;
      const fetched: (readonly [string, RosterEntry])[] = [];
      const links: (readonly [string, string])[] = [];
      const dropped: string[] = [];
      let first: Page | null = null;
      let quadKey: string | undefined;
      let cursor: string | undefined;
      do {
        const page = await api.roster(cursor, since);
        first ??= page;
        quadKey ??= page.quadKey;
        const group = new Map<string, string[]>();
        for (const e of page.entries) if (e.g) group.set(e.g, [...(group.get(e.g) ?? []), e.h]);
        for (const e of page.entries) {
          if (e.gone) {
            dropped.push(e.h);
            continue;
          }
          fetched.push([
            e.h,
            {
              status: e.status,
              state: e.state,
              ...(e.day ? { day: true } : {}),
              ...(e.state === 'in' ? { inDay: dayOf(page.asOf) } : {}),
              ...(e.refuse !== undefined ? { refuse: e.refuse } : {}),
              ...(e.g ? { sib: (group.get(e.g) ?? []).filter((h) => h !== e.h) } : {}),
              ...(e.q ? { q: e.q } : {}),
            },
          ]);
          if (e.q) links.push([e.q, e.h]);
        }
        cursor = page.cursor ?? undefined;
      } while (cursor);
      if (!first?.sig) return;
      if (!delta) await rows.clear();
      const unlink = async (tag: string, via: string) => {
        const p = (await rows.get(QUAD_ROW + tag)) as QuadPointer | undefined;
        if (!p) return;
        const vias = p.vias.filter((v) => v !== via);
        if (vias.length > 0) await rows.set(QUAD_ROW + tag, { vias });
        else await rows.remove(QUAD_ROW + tag);
      };
      // A rotated or retired quad leaves its old link behind unless it goes with the entry's update.
      if (delta)
        for (const [h, e] of fetched) {
          const old = (await entry(h))?.q;
          if (old && old !== e.q) await unlink(old, h);
        }
      await rows.setMany(fetched);
      for (const h of dropped) {
        const gone = await entry(h);
        if (gone?.q) await unlink(gone.q, h);
        await rows.remove(h);
      }
      const pointers = new Map<string, string[]>();
      for (const [tag, via] of links) {
        let vias = pointers.get(tag);
        if (!vias) {
          const held = delta
            ? ((await rows.get(QUAD_ROW + tag)) as QuadPointer | undefined)
            : undefined;
          vias = (held?.vias ?? []).filter((v) => v !== via);
          pointers.set(tag, vias);
        }
        if (!vias.includes(via)) vias.push(via);
      }
      await rows.setMany([...pointers].map(([tag, vias]) => [QUAD_ROW + tag, { vias }] as const));
      // A new epoch brings a new key; a list with none leaves the device with none.
      if (keys) {
        if (quadKey) await keys.set(QUAD_KEY, await importQuadKey(quadKey));
        else if (!delta) await keys.remove(QUAD_KEY);
      }
      const stamp = {
        asOf: first.asOf,
        validUntil: first.validUntil,
        sig: first.sig,
        scopeKey,
        fullAt: delta && before ? before.fullAt : first.asOf,
      };
      await credentials?.replace(first.credentialDownload, stamp);
      await meta.set(META, stamp);
    },
  };
}
