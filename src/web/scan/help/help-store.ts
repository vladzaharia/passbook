import {
  SCAN_HELP_TERMINAL_STATES,
  type ScanHelpRaise,
  type ScanHelpRequest,
  type ScanHelpResolve,
} from '../../../shared/contracts/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { createRedeemer, type RedeemResult } from './auto-redeem.ts';

type HelpApi = Pick<
  ScanApi,
  | 'act'
  | 'undo'
  | 'raiseHelp'
  | 'listHelp'
  | 'helpDetail'
  | 'claimHelp'
  | 'releaseHelp'
  | 'resolveHelp'
  | 'cancelHelp'
>;

export interface HelpSnapshot {
  /** Requests a responder can answer: open or claimed, not lapsed by the clock. */
  open: readonly ScanHelpRequest[];
  /** Requests this device raised, newest first. */
  mine: readonly ScanHelpRequest[];
  /** Responders the last raise rang. 0 hides Ask a manager (SDA §8). */
  lastResponders: number | null;
}

export interface HelpRing {
  id: string;
  level: 'normal' | 'escalated';
  /** `hub` is a doorbell, `poll` a request first seen while the hub was away. */
  source: 'hub' | 'poll';
}

export interface HelpDeps {
  api: HelpApi;
  now(): number;
  newKey(): string;
  onRing(ring: HelpRing): void;
  onRedeemed(id: string, result: RedeemResult): void;
}

/** A second doorbell for the same request inside this window is the same ring (socket and poll). */
export const RING_DEDUPE_MS = 2000;
/** Poll periods while the hub is away (SDA §8). */
export const REQUESTER_POLL_MS = 5000;
export const RESPONDER_POLL_MS = 10_000;

const isTerminal = (r: ScanHelpRequest) =>
  (SCAN_HELP_TERMINAL_STATES as readonly string[]).includes(r.state);

export type HelpStore = ReturnType<typeof createHelpStore>;

/** The help requests this device knows: its own, and for a responder the open ones. The server stays the truth; every message is a reason to read again. */
export function createHelpStore(d: HelpDeps) {
  const byId = new Map<string, ScanHelpRequest>();
  const mine = new Set<string>();
  const rung = new Map<string, number>();
  /** Doorbells being read: the list read must not ring them a second time as a poll. */
  const belling = new Set<string>();
  const listeners = new Set<() => void>();
  let responder = false;
  let hubUp = false;
  let lastResponders: number | null = null;
  let snapshot: HelpSnapshot | null = null;

  const redeemer = createRedeemer({
    api: d.api,
    now: d.now,
    newKey: d.newKey,
    onResult(id, result) {
      d.onRedeemed(id, result);
      void refreshOne(id);
    },
  });

  /** Terminal entries the screens have been handed; they go on the next change. */
  const shown = new Set<string>();
  const prune = () => {
    for (const [id, r] of byId) {
      if (redeemer.holds(id)) continue;
      if ((isTerminal(r) && shown.has(id)) || r.expiresAt <= d.now()) {
        byId.delete(id);
        mine.delete(id);
        shown.delete(id);
        rung.delete(id);
      }
    }
  };
  const emit = () => {
    prune();
    snapshot = null;
    for (const l of listeners) l();
  };
  const live = (r: ScanHelpRequest) =>
    (r.state === 'open' || r.state === 'claimed') && r.expiresAt > d.now();

  function merge(request: ScanHelpRequest): ScanHelpRequest {
    const known = byId.get(request.id);
    if (known && known.version > request.version) return known;
    byId.set(request.id, request);
    if (mine.has(request.id)) void redeemer.consider(request);
    return request;
  }

  async function refreshOne(id: string, signal?: AbortSignal): Promise<void> {
    try {
      merge((await d.api.helpDetail(id, signal ? { signal } : {})).request);
    } catch (error) {
      // A 404 or a dropped connection leaves the row as it was: the next read decides.
      if ((error as { status?: number } | null)?.status === 404) byId.delete(id);
    }
    emit();
  }

  function ring(id: string, level: HelpRing['level'], source: HelpRing['source']) {
    const at = d.now();
    const last = rung.get(id);
    if (last !== undefined && at - last < RING_DEDUPE_MS) return;
    rung.set(id, at);
    d.onRing({ id, level, source });
  }

  /** Reads the open list. A request not seen before rings, unless a doorbell already did. */
  async function refreshOpen(signal?: AbortSignal): Promise<void> {
    if (!responder) return;
    let items: ScanHelpRequest[];
    try {
      items = (await d.api.listHelp({ open: true }, signal ? { signal } : {})).items;
    } catch {
      return;
    }
    const seen = new Set(byId.keys());
    const ids = new Set(items.map((r) => r.id));
    for (const r of items) {
      merge(r);
      if (!seen.has(r.id) && !belling.has(r.id) && r.state === 'open' && !mine.has(r.id) && live(r))
        ring(r.id, r.level, 'poll');
    }
    // Gone from the open list while we thought it open: it was answered or lapsed.
    for (const r of byId.values())
      if (live(r) && !mine.has(r.id) && !ids.has(r.id)) void refreshOne(r.id);
    emit();
  }

  async function refreshMine(signal?: AbortSignal): Promise<void> {
    try {
      const { items } = await d.api.listHelp({ mine: true, open: true }, signal ? { signal } : {});
      for (const r of items) {
        mine.add(r.id);
        merge(r);
      }
    } catch {
      // The poll or the next doorbell reads again.
    }
    emit();
  }

  const change = async (run: () => Promise<ScanHelpRequest>) => {
    try {
      return merge(await run());
    } finally {
      emit();
    }
  };

  return {
    getSnapshot(): HelpSnapshot {
      snapshot ??= {
        open: [...byId.values()]
          .filter((r) => live(r) && !mine.has(r.id))
          .sort((a, b) => a.raisedAt - b.raisedAt),
        mine: [...mine]
          .map((id) => byId.get(id))
          .filter((r): r is ScanHelpRequest => r !== undefined)
          .sort((a, b) => b.raisedAt - a.raisedAt),
        lastResponders,
      };
      for (const r of snapshot.mine) if (isTerminal(r)) shown.add(r.id);
      return snapshot;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    setResponder(on: boolean) {
      responder = on;
    },
    setHubUp(up: boolean) {
      hubUp = up;
    },
    /** Raises a request and holds its act or undo, which redeems when it is approved. */
    async raise(body: ScanHelpRaise): Promise<ScanHelpRequest> {
      const { request, responders } = await d.api.raiseHelp(body);
      mine.add(request.id);
      lastResponders = responders;
      redeemer.hold(request.id, body);
      return change(async () => request);
    },
    cancel: (id: string) => change(() => d.api.cancelHelp(id)),
    claim: (id: string, version: number) => change(() => d.api.claimHelp(id, version)),
    release: (id: string) => change(() => d.api.releaseHelp(id)),
    resolve: (id: string, body: ScanHelpResolve) => change(() => d.api.resolveHelp(id, body)),
    /** The hub rang a responder: read the list, then ring if the request is still open. */
    async doorbell(id: string, level: HelpRing['level'], signal?: AbortSignal) {
      belling.add(id);
      try {
        await refreshOpen(signal);
      } finally {
        belling.delete(id);
      }
      const r = byId.get(id);
      if (r && r.state === 'open' && live(r)) ring(id, level, 'hub');
    },
    /** The hub told the requester its request changed. */
    stateChanged: (id: string, signal?: AbortSignal) => refreshOne(id, signal),
    refreshOpen,
    refreshMine,
    refreshOne,
    /** One poll cycle: the open list for a responder, each waiting request of ours, and a retry of a held redeem. */
    async poll(signal?: AbortSignal) {
      const waiting = [...mine].filter((id) => {
        const r = byId.get(id);
        return r !== undefined && !isTerminal(r);
      });
      await Promise.all([refreshOpen(signal), ...waiting.map((id) => refreshOne(id, signal))]);
    },
    /** Ms until the next poll while the hub is away; null while the hub is up or nothing is waiting. */
    pollDelay(): number | null {
      if (hubUp) return null;
      const waiting = [...mine].some((id) => {
        const r = byId.get(id);
        return r !== undefined && !isTerminal(r);
      });
      if (waiting) return REQUESTER_POLL_MS;
      return responder ? RESPONDER_POLL_MS : null;
    },
    holds: redeemer.holds,
  };
}
