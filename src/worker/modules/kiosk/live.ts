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
const CURSOR = /^(\d{1,15})\.(\d{1,9})\.([01])$/;

interface Cursor {
  at: number;
  epoch: number;
  paused: boolean;
}

const encode = (c: Cursor) => `${c.at}.${c.epoch}.${c.paused ? 1 : 0}`;
/** A bad cursor reads as none: the kiosk then starts from now and refreshes its config on its own. */
const decode = (raw: string | undefined): Cursor | null => {
  const m = raw ? CURSOR.exec(raw) : null;
  return m ? { at: Number(m[1]), epoch: Number(m[2]), paused: m[3] === '1' } : null;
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
  if (!scanner) throw new AppError('KIOSK_ONLY', 403, 'This is for a kiosk.');
  const now = ctx.clock.now();
  const state: Cursor = {
    at: now,
    epoch: scannerEpochsOf(scanner).config,
    paused: (await pausedAtOf(ctx.env.DB, scanner.orgId, scanner.mode, scanner.id)) !== null,
  };
  const since = decode(rawCursor);
  if (!since) return { cursor: encode(state), events: [] };
  const [opened, help] = await Promise.all([
    openedSince(ctx.env.DB, scanner.id, since.at, MAX_EVENTS),
    helpChangedSince(ctx.env.DB, scanner, since.at, MAX_EVENTS),
  ]);
  const timed = [
    ...opened.map((r) => ({ at: r.at, event: { kind: 'handoff_opened', id: r.id } as Event })),
    ...help.map((r) => ({ at: r.at, event: { kind: 'help_updated', id: r.id } as Event })),
  ].sort((a, b) => a.at - b.at);
  const state2: Event[] = [];
  if (state.paused !== since.paused) state2.push({ kind: state.paused ? 'paused' : 'resumed' });
  if (state.epoch !== since.epoch) state2.push({ kind: 'config_changed' });
  const room = MAX_EVENTS - state2.length;
  const kept = timed.slice(0, room);
  const last = kept.at(-1);
  // When more than fit, resume after the last one sent; the state changes ride along and are not repeated.
  const more = timed.length > room && last;
  return {
    cursor: encode(more ? { ...state, at: last.at } : state),
    events: [...kept.map((t) => t.event), ...state2],
  };
}
