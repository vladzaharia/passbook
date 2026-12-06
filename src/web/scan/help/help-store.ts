import {
  SCAN_HELP_TERMINAL_STATES,
  type ScanHelpRaise,
  type ScanHelpRequest,
  type ScanHelpResolve,
} from '../../../shared/contracts/scan-help.ts';
import { createRedeemer } from './auto-redeem.ts';
import { withStepUp } from './help-api.ts';
import { createReceipts } from './help-receipts.ts';
import type { HelpDeps, HelpDetail, HelpRing, HelpSnapshot } from './help-types.ts';
import { scannerHelpOf } from './requester.ts';

/** A second doorbell for the same request inside this window is the same ring (socket and poll). */
export const RING_DEDUPE_MS = 2000;
/** Poll periods while the hub is away (SDA §8). */
export const REQUESTER_POLL_MS = 5000;
export const RESPONDER_POLL_MS = 10_000;

const isTerminal = (r: ScanHelpRequest) =>
  (SCAN_HELP_TERMINAL_STATES as readonly string[]).includes(r.state);

export type { HelpApi, HelpDeps, HelpDetail, HelpRing, HelpSnapshot } from './help-types.ts';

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
  let lastReachable: boolean | null = null;
  let lastNeedsLevel: ScanHelpRequest['needsLevel'];
  const details = new Map<string, HelpDetail>();
  /** What each raise of ours found: how many were rung and whether the level could be reached. */
  const reach = new Map<string, { responders: number; reachable: boolean | null }>();
  /** The Call manager request, and the raise in flight (a second tap joins it). */
  let callId: string | null = null;
  /** The Call manager request lapsed unanswered; the screen shows it until the next call. */
  let lapsed = false;
  let calling: Promise<ScanHelpRequest> | null = null;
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
        details.delete(id);
        reach.delete(id);
        if (callId === id) {
          callId = null;
          lapsed = !isTerminal(r) || r.state === 'expired';
        }
      }
    }
  };
  const receipts = createReceipts(d.api, () => emit());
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
      const detail = await d.api.helpDetail(id, signal ? { signal } : {});
      details.set(id, detail);
      merge(detail.request);
    } catch (error) {
      // A 404 or a dropped connection leaves the row as it was: the next read decides.
      if ((error as { status?: number } | null)?.status === 404) {
        byId.delete(id);
        details.delete(id);
      }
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
        if (r.topic === 'scanner_help' && live(r)) callId ??= r.id;
      }
    } catch {
      // The poll or the next doorbell reads again.
    }
    emit();
  }

  /** Raises, and keeps what the server said about reach. */
  async function send(body: ScanHelpRaise): Promise<ScanHelpRequest> {
    const { request, responders, reachable, needsLevel } = await d.api.raiseHelp(body);
    mine.add(request.id);
    lastResponders = responders;
    lastReachable = reachable ?? null;
    lastNeedsLevel = needsLevel;
    reach.set(request.id, { responders, reachable: reachable ?? null });
    return request;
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
        lastReachable,
        lastNeedsLevel,
        details: Object.fromEntries(details),
        receipts: receipts.items,
        scannerHelp: callId
          ? scannerHelpOf(
              byId.get(callId) ?? null,
              reach.get(callId)?.reachable ?? null,
              reach.get(callId)?.responders ?? null,
              d.now(),
            )
          : lapsed
            ? { s: 'expired' }
            : { s: 'idle' },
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
      const request = await send(body);
      redeemer.hold(request.id, body);
      return change(async () => request);
    },
    /**
     * Call manager: one tap, no confirmation. A second tap while one is in flight or open joins it,
     * and a retry of the raise carries the same key, so the server never holds two.
     */
    raiseScannerHelp(o: { note?: string } = {}): Promise<ScanHelpRequest> {
      const held = callId ? byId.get(callId) : undefined;
      if (held && live(held)) return Promise.resolve(held);
      if (calling) return calling;
      const body: ScanHelpRaise = {
        kind: 'help',
        topic: 'scanner_help',
        idempotencyKey: d.newKey(),
        ...(o.note ? { note: o.note } : {}),
      };
      calling = (async () => {
        const request = await send(body);
        callId = request.id;
        lapsed = false;
        return change(async () => request);
      })().finally(() => {
        calling = null;
      });
      return calling;
    },
    /** Takes back the Call manager request, if one is open. */
    async cancelScannerHelp(): Promise<void> {
      const id = callId;
      if (id) await change(() => d.api.cancelHelp(id));
    },
    cancel: (id: string) => change(() => d.api.cancelHelp(id)),
    claim: (id: string, version: number) => change(() => d.api.claimHelp(id, version)),
    release: (id: string) => change(() => d.api.releaseHelp(id)),
    /** Decides a request. Below the level with a step-up on offer, the PIN tray opens and the same decision goes again with it. */
    resolve: (id: string, body: ScanHelpResolve) =>
      change(() =>
        withStepUp(
          (stepUp) => d.api.resolveHelp(id, stepUp ? { ...body, stepUp } : body),
          d.stepUp,
        ),
      ),
    /** The hub rang a responder: read the list, then ring if the request is still open. */
    async doorbell(id: string, level: HelpRing['level'], signal?: AbortSignal) {
      belling.add(id);
      try {
        await refreshOpen(signal);
      } finally {
        belling.delete(id);
      }
      const r = byId.get(id);
      if (r && r.state === 'open' && live(r)) {
        ring(id, level, 'hub');
        // The card, names and summary come after the ring: the bell must not wait for them.
        await refreshOne(id, signal);
      }
    },
    /** The hub told the requester its request changed. */
    stateChanged: (id: string, signal?: AbortSignal) => refreshOne(id, signal),
    refreshOpen,
    refreshMine,
    /** A receipt doorbell, or the first open: read this person's approvals again. */
    refreshReceipts: (signal?: AbortSignal) => receipts.refresh(signal),
    dropReceipt: receipts.drop,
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
