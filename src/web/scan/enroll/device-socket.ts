/**
 * The device socket (T5, assumed): `GET /api/v1/scan/live?as=device`. It carries only `enroll`
 * messages, which hold an id and a time, never pass data. A message is a nudge: the device then
 * reads `GET /scan/tag-enrollments/pending`, which is the authority. The socket reconnects with a
 * back-off, and every open is a reason to read `pending` again.
 */
import { z } from 'zod';
import {
  ScanLiveResolvedSchema,
  ScanLiveTagJobSchema,
} from '../../../shared/contracts/scan-setups.ts';

const Enroll = z.object({
  enroll: z.object({
    id: z.string().min(1).max(100),
    expiresAt: z.number().optional(),
    cancelled: z.boolean().optional(),
  }),
});
const Resolved = z.object({ resolved: ScanLiveResolvedSchema });
const RollCallNudge = z.object({
  rollCall: z.object({ id: z.string().min(1).max(100), rev: z.number(), ended: z.boolean() }),
});
/** A doorbell: to a responder `{id, expiresAt, level}`, to the requester `{id, state}`. Both are nudges. */
const HelpRing = z.object({
  help: z.object({
    id: z.string().min(1).max(100),
    expiresAt: z.number(),
    level: z.enum(['normal', 'escalated']),
  }),
});
const HelpState = z.object({
  help: z.object({ id: z.string().min(1).max(100), state: z.string() }),
});
/** A note on a request: the id of the request only. */
const HelpNote = z.object({
  help: z.object({ id: z.string().min(1).max(100), noteId: z.string().min(1).max(100) }),
});
/** The approver's receipt doorbell: read the receipts again. */
const ApprovalBell = z.object({ approval: z.object({ id: z.string().min(1).max(100) }) });
/** A Console tag job: ring, take-over or cancellation. A nudge; `GET /scan/tag-jobs/current` is the authority. */
const TagJobMessage = z.object({ tagJob: ScanLiveTagJobSchema });
const Control = z.object({ control: z.literal('reset') });
/** The session was scanned in: nothing to read here, the device reads its own lists again. */
const Pulse = z.object({ pulse: z.literal(1) });
export type DeviceNudge =
  | { kind: 'enroll'; id: string }
  | { kind: 'cancelled'; id: string }
  /** A desk let the person in whom this door refused (WP-G). */
  | { kind: 'resolved'; resolved: z.infer<typeof ScanLiveResolvedSchema> }
  /** A desk started, marked or ended a roll call: read it again. */
  | { kind: 'rollCall'; id: string; rev: number; ended: boolean }
  /** A help request rang this responder device (SDA §10.5). */
  | { kind: 'helpRing'; id: string; expiresAt: number; level: 'normal' | 'escalated' }
  /** A request this device raised changed state: read it again. */
  | { kind: 'helpState'; id: string; state: string }
  /** A note landed on a request this device is part of. */
  | { kind: 'helpNote'; id: string }
  /** The badge of this device's staff member approved something elsewhere: read the receipts. */
  | { kind: 'approval'; id: string }
  /** The hub reset the device: read the request again. */
  | { kind: 'reset' }
  /** A scan was recorded in this device's session. */
  | { kind: 'activity' }
  /** The Console rang this device for a tag job; `takeOver` asks it to leave a busy scan. */
  | { kind: 'tagJob'; id: string; expiresAt: number; takeOver: boolean }
  /** The Console cancelled the tag job. */
  | { kind: 'tagJobCancelled'; id: string };

interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
  readyState: number;
}
export type SocketCtor = new (url: string) => SocketLike;

export interface DeviceSocketDeps {
  url: string;
  onNudge(nudge: DeviceNudge): void;
  /** Every open, the first and each reconnect. */
  onOpen(): void;
  /** Every close, so a caller can fall back to polling while the hub is away. */
  onClose?(): void;
  Socket?: SocketCtor;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export const BACKOFF_MS = [1000, 2000, 5000, 10_000, 30_000] as const;
export const PING_MS = 30_000;

export function connectDeviceSocket(deps: DeviceSocketDeps): { close(): void } {
  const Ctor = deps.Socket ?? (WebSocket as unknown as SocketCtor);
  const later = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clear = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let socket: SocketLike | null = null;
  let retry: unknown = null;
  let ping: unknown = null;
  let attempt = 0;
  let closed = false;

  const stopPing = () => {
    if (ping !== null) clear(ping);
    ping = null;
  };
  const schedulePing = () => {
    stopPing();
    ping = later(() => {
      if (socket?.readyState === 1) socket.send('ping');
      schedulePing();
    }, PING_MS);
  };
  function open() {
    if (closed) return;
    const s = new Ctor(deps.url);
    socket = s;
    s.onopen = () => {
      attempt = 0;
      schedulePing();
      deps.onOpen();
    };
    s.onmessage = ({ data }) => {
      if (typeof data !== 'string') return;
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        return;
      }
      if (typeof json === 'object' && json !== null && 'tagJob' in json) {
        const job = TagJobMessage.safeParse(json);
        if (!job.success) {
          // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
          console.info('scan.tag_job.message_ignored');
          return;
        }
        const m = job.data.tagJob;
        // The first union arm is not strict and drops `cancelled`: read it from the raw message.
        const raw = (json as { tagJob: { cancelled?: unknown } }).tagJob;
        deps.onNudge(
          raw.cancelled === true || !('expiresAt' in m)
            ? { kind: 'tagJobCancelled', id: m.id }
            : { kind: 'tagJob', id: m.id, expiresAt: m.expiresAt, takeOver: m.takeOver === true },
        );
        return;
      }
      const enroll = Enroll.safeParse(json);
      if (enroll.success) {
        const { id, cancelled } = enroll.data.enroll;
        deps.onNudge({ kind: cancelled ? 'cancelled' : 'enroll', id });
        return;
      }
      const resolved = Resolved.safeParse(json);
      const ring = HelpRing.safeParse(json);
      const state = HelpState.safeParse(json);
      if (ring.success) {
        deps.onNudge({ kind: 'helpRing', ...ring.data.help });
        return;
      }
      if (state.success) {
        deps.onNudge({ kind: 'helpState', id: state.data.help.id, state: state.data.help.state });
        return;
      }
      const note = HelpNote.safeParse(json);
      if (note.success) {
        deps.onNudge({ kind: 'helpNote', id: note.data.help.id });
        return;
      }
      const bell = ApprovalBell.safeParse(json);
      if (bell.success) {
        deps.onNudge({ kind: 'approval', id: bell.data.approval.id });
        return;
      }
      const roll = RollCallNudge.safeParse(json);
      if (resolved.success) deps.onNudge({ kind: 'resolved', resolved: resolved.data.resolved });
      else if (roll.success) deps.onNudge({ kind: 'rollCall', ...roll.data.rollCall });
      else if (Control.safeParse(json).success) deps.onNudge({ kind: 'reset' });
      else if (Pulse.safeParse(json).success) deps.onNudge({ kind: 'activity' });
    };
    s.onclose = () => {
      stopPing();
      // A socket that is no longer the current one must not say the hub is down.
      if (closed || socket !== s) return;
      socket = null;
      deps.onClose?.();
      const wait = BACKOFF_MS[Math.min(attempt++, BACKOFF_MS.length - 1)] ?? 30_000;
      retry = later(() => {
        retry = null;
        open();
      }, wait);
    };
    s.onerror = () => s.close();
  }
  open();
  return {
    close() {
      closed = true;
      stopPing();
      if (retry !== null) clear(retry);
      const s = socket;
      socket = null;
      if (s) {
        s.onclose = null;
        s.close();
      }
    },
  };
}

export const deviceSocketUrl = (loc: { protocol: string; host: string }): string =>
  `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/api/v1/scan/live?as=device`;
