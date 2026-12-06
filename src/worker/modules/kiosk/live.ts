import type { z } from 'zod';
import type { KioskLiveSnapshotSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scannerEpochsOf } from '../scan/repo-device.ts';
import { pausedAtOf } from '../scan/repo-device-pause.ts';
import { helpChangedSince, openedSince } from './repo-handoffs.ts';

type Snapshot = z.infer<typeof KioskLiveSnapshotSchema>;
type Event = Snapshot['events'][number];

const MAX_EVENTS = 50;
/** A row can commit a moment after the poll that missed it, so a cursor at "now" sits this far back. Events are idempotent. */
const BACK_OFF_MS = 3000;
const CURSOR = /^(\d{1,15})\.(\d{1,9})\.([01])(?:\.([0-9A-Za-z_-]{1,40}))?$/;

interface Cursor {
  at: number;
  epoch: number;
  paused: boolean;
  /** Last event sent at `at`; none means everything from `at` on. */
  id?: string;
}

const encode = (c: Cursor) => `${c.at}.${c.epoch}.${c.paused ? 1 : 0}${c.id ? `.${c.id}` : ''}`;
/** A bad cursor reads as none: the kiosk then starts from now and refreshes its config on its own. */
const decode = (raw: string | undefined): Cursor | null => {
  const m = raw ? CURSOR.exec(raw) : null;
  return m ? { at: Number(m[1]), epoch: Number(m[2]), paused: m[3] === '1', id: m[4] } : null;
};

/**
 * What changed for this kiosk since its cursor, read from D1: its handoffs opened, its help requests moved,
 * its pause and config epoch. It never reads another kiosk's rows and carries no names.
 */
export async function kioskLive(
  ctx: ServiceContext,
  actor: ScanActor,
  rawCursor: string | undefined,
): Promise<Snapshot> {
  const scanner = actor.scanner;
  if (!scanner) throw new AppError('KIOSK_ONLY', 403, 'This is for a Lobby.');
  const now = ctx.clock.now();
  const state: Cursor = {
    at: Math.max(0, now - BACK_OFF_MS),
    epoch: scannerEpochsOf(scanner).config,
    paused: (await pausedAtOf(ctx.env.DB, scanner.orgId, scanner.mode, scanner.id)) !== null,
  };
  const since = decode(rawCursor);
  if (!since) return { cursor: encode(state), events: [] };
  const from = { at: since.at, id: since.id ?? '' };
  const [opened, help] = await Promise.all([
    openedSince(ctx.env.DB, scanner.id, from, MAX_EVENTS + 1),
    helpChangedSince(ctx.env.DB, scanner, from, MAX_EVENTS + 1),
  ]);
  const timed = [
    ...opened.map((r) => ({
      at: r.at,
      id: r.id,
      event: { kind: 'handoff_opened', id: r.id } as Event,
    })),
    ...help.map((r) => ({
      at: r.at,
      id: r.id,
      event: { kind: 'help_updated', id: r.id } as Event,
    })),
  ].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const state2: Event[] = [];
  if (state.paused !== since.paused) state2.push({ kind: state.paused ? 'paused' : 'resumed' });
  if (state.epoch !== since.epoch) state2.push({ kind: 'config_changed' });
  const room = MAX_EVENTS - state2.length;
  const kept = timed.slice(0, room);
  const last = kept.at(-1);
  // When more than fit, resume after the last one sent; the state changes ride along and are not repeated.
  const more = timed.length > room && last;
  return {
    cursor: encode(more ? { ...state, at: last.at, id: last.id } : state),
    events: [...kept.map((t) => t.event), ...state2],
  };
}
