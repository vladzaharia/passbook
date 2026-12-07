/**
 * Look up (identify): its mode, view, events and commands. They live beside the frozen `types.ts`
 * the way the assign loop does: `MachineState.identify` is optional (absent means check-in), the
 * runner knows the commands, and the prefix guards below tell them apart.
 */
import type { z } from 'zod';
import type {
  IdentifyResultSchema,
  IdentifyVia,
  ScanIdentifyAccessSchema,
} from '../../../shared/contracts/scan-identify.ts';
import type { ScanInput } from '../input/types.ts';
import type { Cmd, FailCode } from './types.ts';

export type IdentifyResult = z.infer<typeof IdentifyResultSchema>;
export type IdentifyAccess = z.infer<typeof ScanIdentifyAccessSchema>;
export type ScanMode = 'check_in' | 'identify';

/** What the list knows with no connection: status facts only, never a name. */
export interface OfflineLook {
  listed: boolean;
  status: 'active' | 'voided' | 'removed' | null;
  state: 'in' | 'out' | null;
  /** When the list was cut; null when there is none to trust. */
  listAt: number | null;
}

export type LookView =
  | { s: 'checking'; key: string; input: ScanInput; via: IdentifyVia; since: number }
  | { s: 'record'; key: string; input: ScanInput; result: IdentifyResult; since: number }
  | { s: 'offline'; input: ScanInput; look: OfflineLook; since: number }
  | { s: 'failed'; input: ScanInput; reason: FailCode; since: number; retryAfterMs?: number };

export interface IdentifyState {
  mode: ScanMode;
  /** The session's answer: absent until it loads. Never recomputed here. */
  access: IdentifyAccess | null;
  view: LookView | null;
  /** The permission went away under an open Look up: the screen flashes the mode it fell back to. */
  dropped: boolean;
}

export const FRESH_IDENTIFY: IdentifyState = {
  mode: 'check_in',
  access: null,
  view: null,
  dropped: false,
};

export type IdentifyEvent =
  /** The session DTO's `identify` (or staff sign-in's), with this device's remembered mode. */
  | { type: 'identify.access'; access: IdentifyAccess | null; stored: ScanMode | null }
  /** The staff member picked a mode. Closes whatever result is open. */
  | { type: 'identify.mode'; mode: ScanMode }
  /** Sign-out, a staff switch or a device-type switch: back to the start mode. */
  | { type: 'identify.reset' }
  | { type: 'identify.close' }
  | { type: 'identified'; key: string; result: IdentifyResult }
  | {
      type: 'identify.failed';
      key: string;
      error: FailCode;
      /** The server's stable code, when it sent one. */
      code: string | null;
      retryAfterMs?: number;
    }
  /** The offline controller's status answer to an identify read. */
  | { type: 'identify.looked'; key: string; look: OfflineLook }
  /** "Check in now" on one pass of the open record. */
  | { type: 'identify.checkin'; passId: string };

export type IdentifyCmd =
  | { c: 'identify'; key: string; input: ScanInput; via: IdentifyVia }
  | { c: 'identify.look'; key: string; input: ScanInput }
  | { c: 'identify.checkin'; key: string; passId: string; identifyId: string }
  /** The mode to keep for this device and staff member; null clears it. */
  | { c: 'identify.persist'; mode: ScanMode | null };

export const asIdentifyCmd = (cmd: IdentifyCmd): Cmd => cmd as unknown as Cmd;
export const isIdentifyCmd = (cmd: Cmd): cmd is Cmd & IdentifyCmd =>
  typeof (cmd as { c: string }).c === 'string' && (cmd as { c: string }).c.startsWith('identify');
export const isIdentifyEvent = (event: { type: string }): event is IdentifyEvent =>
  event.type.startsWith('identify.') || event.type === 'identified';

export const modeOf = (s: { identify?: IdentifyState | undefined }): ScanMode =>
  s.identify?.mode ?? 'check_in';
