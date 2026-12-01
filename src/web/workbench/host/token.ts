import { z } from 'zod';
import { ApiError } from '../../lib/errors.ts';
import { forgetFreshKeys } from './fresh-key.ts';
import { sessionJson } from './session-fetch.ts';
import { resetSessionGone } from './session-gone.ts';

/**
 * The Workbench token (design §2.3): minted per org from the session, pinned to Test, 15 minutes,
 * renewed at 12 while the tab is visible. It lives in this module's memory only: never storage, a
 * cookie, a URL, the DOM or anything shown.
 */
export const TOKEN_PATH = '/api/v1/workbench/token';
export const RENEW_MS = 12 * 60_000;
const MARGIN_MS = 3 * 60_000;
const FLOOR_MS = 60_000;
/** The lifetime assumed when the server's clock cannot be read from the mint response. */
const DEFAULT_TTL_MS = 15 * 60_000;

const MintSchema = z.object({
  token: z.string().min(1),
  orgId: z.string(),
  mode: z.literal('test'),
  expiresAt: z.number(),
  subject: z.enum(['sandbox_key', 'member']),
});

interface Held {
  value: string;
  /** Device time: the server's lifetime counted from when this device received the mint. */
  renewAt: number;
}

const held = new Map<string, Held>();
/** A sandbox with no usable key answers 409 until a key is made: the answer is kept, so calls do not mint again each time. */
const REFUSED_MS = 60_000;
const refused = new Map<string, { error: ApiError; until: number }>();
const refusalSubs = new Set<() => void>();
const tellRefusal = () => {
  for (const sub of refusalSubs) sub();
};
const inflight = new Map<string, Promise<string>>();
/** Per org, counts key changes: a mint begun before one never keeps its refusal. */
const epochs = new Map<string, number>();
const bump = (orgId: string) => {
  epochs.set(orgId, (epochs.get(orgId) ?? 0) + 1);
  revision++;
  // A mint begun before the change would answer the stale refusal again.
  inflight.delete(orgId);
};
/** Counts key changes in this tab and the others: a reader that failed on a refusal reads again when it moves. */
let revision = 0;
export const keyRevision = (): number => revision;
const channel =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('workbench-token') : null;
/** A key made, shown or changed in another tab: this tab's remembered refusal is stale. */
if (channel)
  channel.onmessage = (e: MessageEvent<{ orgId?: string }>) => {
    if (e.data?.orgId) {
      bump(e.data.orgId);
      refused.delete(e.data.orgId);
    }
    tellRefusal();
  };

/** The 409 the org's mint last answered, while it is kept; the banner reads it. */
export function keyRefusal(orgId: string | undefined): ApiError | null {
  const r = orgId ? refused.get(orgId) : undefined;
  return r && Date.now() < r.until ? r.error : null;
}

/** Called when a refusal is kept or cleared. */
export function onRefusal(fn: () => void): () => void {
  refusalSubs.add(fn);
  return () => refusalSubs.delete(fn);
}

/** A key was made, rolled, revoked or shown: the remembered refusal goes here and in every tab. */
export function keysChanged(orgId: string): void {
  bump(orgId);
  refused.delete(orgId);
  tellRefusal();
  channel?.postMessage({ orgId });
}
const subs = new Set<() => void>();
/** Bumped by `forgetTokens`: a mint begun before it never lands. */
let generation = 0;

/**
 * When a token is due, on this device's clock: 12 minutes in, or 3 before its end when the server
 * gave less, never sooner than a minute. `ttl` is the server's own `expiresAt` minus its own now
 * (the mint response's `Date`), so a device clock that is wrong changes nothing.
 */
export function renewAt(now: number, ttl: number): number {
  return now + Math.max(FLOOR_MS, Math.min(RENEW_MS, ttl - MARGIN_MS));
}

/** The server's remaining lifetime for a mint response; the usual 15 minutes without its `Date`. */
export function serverTtl(expiresAt: number, dateHeader: string | null): number {
  const serverNow = dateHeader ? Date.parse(dateHeader) : Number.NaN;
  return Number.isFinite(serverNow) ? expiresAt - serverNow : DEFAULT_TTL_MS;
}

/** Called after every mint: the renewal timer plans again from the new due time. */
export function onTokenMinted(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

async function mint(orgId: string, csrf: string): Promise<string> {
  const started = generation;
  const epoch = epochs.get(orgId) ?? 0;
  const blocked = refused.get(orgId);
  if (blocked && Date.now() < blocked.until) throw blocked.error;
  refused.delete(orgId);
  let date: string | null = null;
  const body = await sessionJson(TOKEN_PATH, MintSchema, {
    method: 'POST',
    body: { orgId },
    csrf,
    onResponse: (res) => {
      date = res.headers.get('date');
    },
  }).catch((error: unknown) => {
    if (
      error instanceof ApiError &&
      error.status === 409 &&
      started === generation &&
      epoch === (epochs.get(orgId) ?? 0)
    ) {
      refused.set(orgId, { error, until: Date.now() + REFUSED_MS });
      tellRefusal();
    }
    throw error;
  });
  // A token for another org, or not Test, is never used.
  if (body.orgId !== orgId) throw new Error('Workbench token for another organization.');
  // The person changed while it was minting: it belongs to nobody now.
  if (started !== generation) throw new Error('Workbench token request superseded.');
  held.set(orgId, {
    value: body.token,
    renewAt: renewAt(Date.now(), serverTtl(body.expiresAt, date)),
  });
  // A mint worked, so the session is there.
  resetSessionGone();
  for (const sub of subs) sub();
  return body.token;
}

/**
 * The org's token, minted first when none is held or it is due (or `force`, the renewal timer's).
 * One mint at a time per org.
 */
export function workbenchToken(orgId: string, csrf: string, force = false): Promise<string> {
  const current = held.get(orgId);
  if (!force && current && Date.now() < current.renewAt) return Promise.resolve(current.value);
  let pending = inflight.get(orgId);
  if (!pending) {
    const own: Promise<string> = mint(orgId, csrf).finally(() => {
      // A key change may have started a newer mint: only this call's own entry goes.
      if (inflight.get(orgId) === own) inflight.delete(orgId);
    });
    pending = own;
    inflight.set(orgId, own);
  }
  return pending;
}

/** Milliseconds until the org's token is due, or null when none is held. */
export function dueIn(orgId: string, now = Date.now()): number | null {
  const current = held.get(orgId);
  return current ? Math.max(0, current.renewAt - now) : null;
}

/** The server refused `used`: forget it, so the next call mints. A newer token stays. */
export function dropToken(orgId: string, used?: string): void {
  if (used === undefined && refused.delete(orgId)) tellRefusal();
  if (used !== undefined && held.get(orgId)?.value !== used) return;
  held.delete(orgId);
}

/** Sign-out and principal changes: no token outlives its session. */
export function forgetTokens(): void {
  forgetFreshKeys();
  generation++;
  held.clear();
  refused.clear();
  tellRefusal();
  inflight.clear();
}
