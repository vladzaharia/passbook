/** Offline check-in for one scanning session. */

import { normalisePrintCode } from '../../../shared/print-code.ts';
import { QUAD_LENGTH } from '../../../shared/quad-code.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import { todayKey } from '../../lib/format.ts';
import { typedCode } from '../input/typed-print-code.ts';
import { TAG_REPAIR } from '../machine/assign-state.ts';
import type { OfflineLook } from '../machine/identify-state.ts';
import { localOutcome } from '../machine/outcome.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { Counts, ScanInput, ScanOutcome } from '../machine/types.ts';
import type { CredentialReader } from './credential-reader.ts';
import { decide } from './decide.ts';
import { rollingRosterForm, rosterHash } from './hash.ts';
import { pendingOf, QueueRefusedError, type QueueStore } from './queue-store.ts';
import { type QueueView, queueView } from './queue-view.ts';
import type { QuadFound, RosterApi, RosterStore } from './roster.ts';
import { type BatchApi, syncQueue } from './sync.ts';
import type { UnitRuntime } from './unit-runtime.ts';
import type { KeyValue } from './wipe.ts';

const REFRESH_MS = 60_000;
const DRAIN_MS = 15_000;
const BACKOFF_MS = [2000, 4000, 8000, 16_000, 32_000, 60_000] as const;
const CONFLICTS = 'conflicts';
/** A scan code is 26 base32 characters; a typed one may be lower case, spaced or dashed. */
const SCAN_CODE = /^[A-Z2-7]{26}$/;

export interface OfflineEmit {
  outcome(key: string, outcome: ScanOutcome): void;
  queue(q: { pending: number; oldestAt: number | null; conflicts: number }): void;
  status(s: { listAt: number | null; syncing: boolean }): void;
  /** A Look up answered from the list: status only, never a name. */
  identify?(key: string, look: OfflineLook): void;
}

export interface OfflineDeps {
  mode: Exclude<OfflineMode, 'stop'>;
  scannerId: string;
  api: RosterApi & BatchApi;
  queue: QueueStore;
  roster: RosterStore;
  credentials?: CredentialReader;
  units?: UnitRuntime;
  exclusive?: boolean;
  meta: KeyValue<number>;
  clock: ClockPort;
  online(): boolean;
  /** The session and config revision the door is running now. A list cut for another is stale. */
  scope(): string;
  /** The venue's zone: a daily `in` lasts one day there. */
  timeZone(): string;
  counts(): Counts | null;
  /** The staff signed in now, kept on each queued read. */
  staffId?(): string | null;
  emit: OfflineEmit;
}

/** The hashes a read could be on the list as: the code as read, and its scan-code form. */
async function hashesOf(code: string): Promise<string[]> {
  const read = code.trim();
  const rolling = rollingRosterForm(read);
  if (rolling) return [await rosterHash(rolling)];
  const printed = normalisePrintCode(read);
  const upper = read.toUpperCase().replace(/[\s-]/g, '');
  const canonical = 'code' in printed ? printed.code : SCAN_CODE.test(upper) ? upper : read;
  const forms = canonical !== read ? [read, canonical] : [read];
  return Promise.all(forms.map(rosterHash));
}

/** How long an online request waits for the queue to be sent. */
const SYNC_WAIT_MS = 30_000;

export function createOfflineController(d: OfflineDeps) {
  const dayOf = (t: number) => todayKey(d.timeZone(), t);
  let timer: unknown = null;
  let stopped = false;
  let running = false;
  let failures = 0;
  let refreshedAt = 0;
  let conflicts = 0;

  async function publish(syncing = false) {
    // Disposal closes the database while an earlier transaction may still be completing.
    if (stopped) return;
    const stamp = await d.roster.meta();
    if (stopped) return;
    const live =
      !d.exclusive &&
      d.mode === 'list' &&
      stamp !== null &&
      stamp.scopeKey === d.scope() &&
      stamp.validUntil > d.clock.now();
    d.emit.status({ listAt: live ? stamp.asOf : null, syncing });
    if (stopped) return;
    const rows = await d.queue.all();
    if (!stopped) d.emit.queue({ ...pendingOf(rows), conflicts });
  }

  /** One pass: top up the list, then send what is queued. A failure backs the next pass off. */
  let current: Promise<void> | null = null;
  function cycle(): Promise<void> {
    if (running || stopped) return current ?? Promise.resolve();
    current = run();
    return current;
  }
  async function run() {
    running = true;
    try {
      if (d.online()) {
        const now = d.clock.now();
        // The queue goes first: the server dates a read no earlier than the last list it served, so a
        // refresh before the send would make every read queued on the old list late.
        if (d.units && (await d.units.state()) === 'used') await d.units.freeze();
        if ((await d.queue.all()).length > 0) {
          await publish(true);
          const result = await syncQueue(d.api, d.queue, await d.roster.meta(), d.units?.settle);
          conflicts += result.conflicts;
          if (result.conflicts > 0) await d.meta.set(CONFLICTS, conflicts);
        }
        if (!d.exclusive && d.mode === 'list' && now - refreshedAt >= REFRESH_MS) {
          await d.roster.refresh(d.api, now, d.scope(), dayOf);
          refreshedAt = now;
        }
      }
      failures = 0;
    } catch (error) {
      // The connection or the server failed; the queue is intact and the same keys go up again.
      void error;
      failures += 1;
    } finally {
      running = false;
      await publish().catch((error: unknown) => void error);
      schedule();
    }
  }

  function schedule() {
    if (stopped) return;
    if (timer !== null) d.clock.clearTimeout(timer);
    const wait =
      failures > 0 ? (BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? DRAIN_MS) : DRAIN_MS;
    timer = d.clock.setTimeout(() => void cycle(), wait);
  }

  /** The list entry of a code, if the list is live for this session. */
  async function entryOf(code: string, now: number, method?: ScanInput['method']) {
    // A typed 8-character code is a QuadCode: it matches the keyed tags, never a scan-code hash.
    const quad =
      d.mode === 'list' && method === 'manual'
        ? (typedCode(code) as { code: string } | null)?.code
        : undefined;
    const quadCode = quad && quad.length === QUAD_LENGTH ? quad : null;
    const hashes = d.mode === 'list' && !quadCode ? await hashesOf(code) : [];
    const stamp = await d.roster.meta();
    const fresh = stamp !== null && stamp.scopeKey === d.scope() && stamp.validUntil > now;
    const found = fresh
      ? quadCode
        ? await d.roster.findQuad(quadCode)
        : await d.roster.find(hashes)
      : null;
    // A daily `in` from an earlier venue day no longer holds.
    const entry =
      found?.day && found.state === 'in' && found.inDay !== dayOf(now)
        ? { ...found, state: null }
        : found;
    return { hashes, fresh, stamp, entry, found, quadCode };
  }

  return {
    units: d.units,
    /** Loads what a reload left, then starts the loop. */
    async start() {
      if (stopped) return;
      conflicts = (await d.meta.get(CONFLICTS)) ?? 0;
      await publish();
      void cycle();
    },
    /** A read with no connection. The verdict goes back to the machine under the same key. */
    async decide(key: string, input: ScanInput, unverified: boolean, origin?: 'identify') {
      const code = input.code?.trim() ?? '';
      const now = d.clock.now();
      if (d.exclusive || input.tag) {
        let result: 'saved' | 'advisory' | 'repeat' | 'online' | 'repair' = 'online';
        if (!unverified && !origin && !stopped) {
          try {
            if (d.units) result = await d.units.decide({ ...input, id: key });
            else if (d.credentials && d.mode === 'list')
              result = await d.credentials.decide(key, input, d.staffId?.() ?? null);
          } catch {
            // Storage, validation and seal errors all require an online review.
            result = 'online';
          }
        }
        const answer =
          result === 'online' || result === 'repair'
            ? localOutcome('system', result === 'repair' ? TAG_REPAIR : 'network', d.counts())
            : result === 'advisory'
              ? localOutcome('queued', 'saved_offline', d.counts(), {
                  at: now,
                  action: { id: 'check_in', kind: 'check_in', label: 'Basic · unverified' },
                })
              : decide({
                  mode: 'list',
                  unverified: false,
                  method: input.method,
                  now,
                  counts: d.counts(),
                  listAt: now,
                  entry: { status: 'active', state: result === 'saved' ? null : 'in' },
                }).outcome;
        d.emit.outcome(key, answer);
        if (result === 'saved' || result === 'advisory') await publish();
        return;
      }
      // A card picked from a search has no code to hash or send: it needs a connection.
      if (!code) {
        d.emit.outcome(key, localOutcome('system', 'network', d.counts()));
        return;
      }
      // A typed paper code that fails its check is a typo: refuse it without a roster lookup. Reads are never refused.
      if (input.method === 'manual' && typedCode(code) === 'bad') {
        d.emit.outcome(key, localOutcome('refused', 'not_found', d.counts()));
        return;
      }
      const { hashes, fresh, stamp, entry, found, quadCode } = await entryOf(
        code,
        now,
        input.method,
      );
      const verdict = decide({
        mode: d.mode,
        unverified,
        entry,
        listAt: fresh && stamp ? stamp.asOf : null,
        counts: d.counts(),
        now,
        ...(quadCode ? { quad: true } : {}),
        method: input.method,
      });
      if (verdict.door) {
        const staffId = d.staffId?.();
        try {
          await d.queue.add({
            key,
            scannerId: d.scannerId,
            code,
            method: input.method,
            clientTs: now,
            door: verdict.door,
            ...(staffId ? { staffId } : {}),
            ...(origin ? { origin } : {}),
          });
        } catch (error) {
          if (!(error instanceof QueueRefusedError)) throw error;
          // No seal key: the read is not kept and the door says it needs a connection.
          d.emit.outcome(key, localOutcome('system', 'network', d.counts()));
          return;
        }
        if (verdict.markIn) {
          const quadFound = quadCode ? (found as QuadFound | null) : null;
          // Several passes under one tag: none is marked, the door checks the pass.
          const marked = quadCode ? (quadFound?.vias.length === 1 ? quadFound.vias : []) : hashes;
          for (const h of marked) await d.roster.markIn(h, dayOf(now));
        }
      }
      d.emit.outcome(key, verdict.outcome);
      await publish();
    },
    /** A Look up with no connection: whether the list has the code and its status, no names. */
    async identify(key: string, input: ScanInput) {
      const code = input.code?.trim() ?? '';
      const gone = (listed: boolean): OfflineLook => ({
        listed,
        status: null,
        state: null,
        listAt: null,
      });
      if (d.exclusive || !code || !d.emit.identify) {
        d.emit.outcome(key, localOutcome('system', 'network', d.counts()));
        return;
      }
      if (input.method === 'manual' && typedCode(code) === 'bad') {
        d.emit.identify(key, gone(false));
        return;
      }
      const { fresh, stamp, entry } = await entryOf(code, d.clock.now(), input.method);
      const listAt = fresh && stamp ? stamp.asOf : null;
      d.emit.identify(
        key,
        entry
          ? { listed: true, status: entry.status, state: entry.state ?? null, listAt }
          : { ...gone(false), listAt },
      );
    },
    /** The session or its config changed: the list is stale; fetch the new one now. */
    rescope() {
      refreshedAt = 0;
      void publish().then(() => this.kick());
    },
    /** The queue as the shift sheet lists it. */
    async queueRows(): Promise<QueueView[]> {
      return queueView(await d.queue.all());
    },
    /**
     * Send what is queued before an online request, waiting for it (30 s at most). A failed sync, no
     * connection or an empty queue returns at once: the request goes on.
     */
    async syncNow() {
      if (stopped || !d.online() || (await d.queue.all()).length === 0) return;
      await Promise.race([
        cycle(),
        new Promise<void>((resolve) => setTimeout(resolve, SYNC_WAIT_MS)),
      ]);
    },
    /** Sync now: the button, `online` and a return to the page. */
    kick() {
      failures = 0;
      void cycle();
    },
    dispose() {
      stopped = true;
      if (timer !== null) d.clock.clearTimeout(timer);
    },
  };
}

export type OfflineController = ReturnType<typeof createOfflineController>;
