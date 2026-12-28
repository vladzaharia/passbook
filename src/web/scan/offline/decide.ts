/**
 * The door's verdict for a read with no connection (O8), from the list alone. Pure: the controller
 * hashes the code, looks it up and queues what this returns. Nothing here knows a holder; the list has none.
 */
import { ACCEPTED_CODE_KINDS } from '../../../shared/contracts/accepted-codes.ts';
import type { ScanMethod } from '../../../shared/contracts/scan.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import { localOutcome } from '../machine/outcome.ts';
import type { Counts, ScanOutcome } from '../machine/types.ts';
import type { QueueRow } from './queue-store.ts';
import type { RosterEntry } from './roster.ts';

export interface DecideInput {
  mode: Exclude<OfflineMode, 'stop'>;
  /** Staff tapped Let in on a Staff decide prompt. */
  unverified: boolean;
  /** The list entry for the code, if it is on it. */
  entry: RosterEntry | null;
  /** When the list was cut, or null when there is none or it has expired. */
  listAt: number | null;
  counts: Counts | null;
  now: number;
  /** The read is a typed QuadCode matched on the list: listed, never verified. */
  quad?: boolean;
  /** How the code was read; a kind the entry refuses is refused here too (LC2 pulls this forward from LC4). */
  method: ScanMethod;
}

/** The kinds a read by this method could be: it cannot tell a LiveCode from a print, or basic from secure. */
const KINDS_BY_METHOD: Record<ScanMethod, readonly string[]> = {
  manual: ['typed'],
  nfc: ['basic-nfc', 'secure-nfc'],
  camera: ['print', 'live'],
  wedge: ['print', 'live'],
};

/** True when the entry refuses a kind this read could be. A refuse value the client cannot read refuses. */
export function refusedOffline(refuse: unknown, method: ScanMethod): boolean {
  if (refuse === undefined) return false;
  const known: readonly unknown[] = ACCEPTED_CODE_KINDS;
  if (!Array.isArray(refuse) || !refuse.every((k) => known.includes(k))) return true;
  return KINDS_BY_METHOD[method].some((k) => refuse.includes(k));
}

export interface Decision {
  outcome: ScanOutcome;
  /** How to queue the read; null when it needs no record. */
  door: QueueRow['door'] | null;
  /** Mark the hash in, so a second read is a repeat. */
  markIn: boolean;
}

const CHECK_IN = { id: 'check_in', label: 'Checked in', kind: 'check_in' } as const;
const LET_IN = { id: 'check_in', label: 'Let in', kind: 'check_in' } as const;

const refuse = (
  reason: 'not_found' | 'voided' | 'removed' | 'not_listed' | 'code_not_accepted',
  i: DecideInput,
): Decision => ({
  outcome: localOutcome('refused', reason, i.counts, { at: i.listAt }),
  door: 'refused',
  markIn: false,
});

/** A typed QuadCode on the list: staff look at the pass, and the read is saved as unverified. Never a plain green. */
function quadListed(i: DecideInput): Decision {
  if (!i.unverified)
    return {
      outcome: localOutcome('heads_up', 'quad_listed', i.counts, { action: LET_IN }),
      door: null,
      markIn: false,
    };
  return {
    outcome: localOutcome('queued', 'saved_offline', i.counts, { at: i.now, action: CHECK_IN }),
    door: 'unverified',
    markIn: true,
  };
}

/** A compact record proves repeatable eligibility. Only a separate unit allocation can spend a ticket. */
export function basicOutcome(
  result: 'advisory' | 'saved' | 'repeat',
  counts: Counts | null,
  at: number,
): ScanOutcome {
  if (result === 'repeat') return localOutcome('heads_up', 'basic_repeat', counts, { at });
  if (result === 'advisory') return localOutcome('heads_up', 'basic_unverified', counts, { at });
  return localOutcome('queued', 'basic_listed', counts, { at });
}

export function decide(i: DecideInput): Decision {
  if (i.mode === 'decide') {
    if (!i.unverified)
      return {
        outcome: localOutcome('heads_up', 'offline_decide', i.counts, { action: LET_IN }),
        door: null,
        markIn: false,
      };
    return {
      outcome: localOutcome('queued', 'saved_offline', i.counts, { at: i.now, action: CHECK_IN }),
      door: 'unverified',
      markIn: false,
    };
  }
  if (i.listAt === null)
    return { outcome: localOutcome('system', 'network', i.counts), door: null, markIn: false };
  if (!i.entry) return refuse('not_listed', i);
  if (i.entry.status !== 'active')
    return refuse(i.entry.status === 'voided' ? 'voided' : 'removed', i);
  if (refusedOffline(i.entry.refuse, i.method)) return refuse('code_not_accepted', i);
  if (i.quad && i.entry.state !== 'in') return quadListed(i);
  if (i.entry.state === 'in')
    return {
      outcome: localOutcome('heads_up', 'already_done', i.counts, { action: CHECK_IN }),
      door: 'refused',
      markIn: false,
    };
  return {
    outcome: localOutcome('queued', 'saved_offline', i.counts, { at: i.now, action: CHECK_IN }),
    door: 'listed',
    markIn: true,
  };
}
