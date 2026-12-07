import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { IdentifyOutcome, IdentifyRecord } from '../../../shared/contracts/scan-identify.ts';
import type { ScanReason } from '../../../shared/contracts/scan-reasons.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';

type IdentifyPass = IdentifyRecord['passes'][number];

/** Reasons that never show a record: another mode, a code that is not the credential, a channel that is off. */
const NO_RECORD = new Set<ScanReason>([
  'rolling_static',
  'code_not_accepted',
  'code_expired',
  'not_accepted',
  'test_pass',
  'live_pass',
  'channel_off',
  'code_replaced',
  'print_replaced',
  'ambiguous',
]);

const noRecord = (reason: ScanReason | null): boolean =>
  reason !== null && (NO_RECORD.has(reason) || reason.startsWith('tag_'));

/** What a read comes to: a record, no match, or a refusal that names no pass. */
export function classify(ev: ScanEvaluation): { outcome: IdentifyOutcome; reason?: ScanReason } {
  const reason = ev.outcome.reason;
  if (noRecord(reason) && reason) return { outcome: 'refused', reason };
  if (!ev.evaluatedSnapshot) return { outcome: 'not_found', reason: 'not_found' };
  return { outcome: 'identified' };
}

const statusOf = (reason: ScanReason | null): IdentifyPass['status'] => {
  if (reason === 'voided' || reason === 'print_voided') return 'voided';
  if (reason === 'removed') return 'removed';
  if (reason === 'expired' || reason === 'guest_expired' || reason === 'ended') return 'expired';
  return 'active';
};

/** One pass of the record, from the same outcome its door verdict would show. */
export function passOf(ev: ScanEvaluation, rollingFresh: boolean): IdentifyPass | null {
  const snapshot = ev.evaluatedSnapshot;
  if (!snapshot) return null;
  const outcome: ScanOutcome = ev.outcome;
  const card = outcome.card;
  const checkIn = card?.checkIn ?? outcome.checkIn;
  const enteredAt = checkIn?.inside ? checkIn.enteredAt : null;
  const occupied = card?.occupancy?.state === 'in' ? card.occupancy.since : null;
  const since = enteredAt ?? occupied;
  const allowed = outcome.kind === 'ready' || outcome.kind === 'ok';
  const reason = allowed ? undefined : (outcome.reason ?? undefined);
  return {
    passId: snapshot.pass.id,
    title: card?.title ?? outcome.display?.identity.holder ?? '',
    status: card?.status ?? statusOf(outcome.reason),
    validity: {
      from: card?.validFrom ?? checkIn?.validFrom ?? null,
      until: card?.validUntil ?? checkIn?.validUntil ?? null,
    },
    inNow: since === null ? null : { since },
    ...(rollingFresh ? { rolling: { fresh: true as const } } : {}),
    actions: [
      {
        id: 'check_in',
        label: outcome.action?.label ?? card?.actions[0]?.label ?? SCAN_IDENTIFY_COPY.mode.checkIn,
        allowed,
        ...(reason ? { reason } : {}),
      },
    ],
  };
}

/** The holder and recent scans, from the first pass's own card. */
export function holderOf(ev: ScanEvaluation): Pick<IdentifyRecord, 'holder' | 'recent'> {
  const outcome = ev.outcome;
  const card = outcome.card;
  const display = card?.display ?? outcome.display ?? null;
  return {
    holder: {
      title: display?.identity.holder ?? card?.title ?? '',
      subtitle: card?.subtitle ?? null,
      photoUrl: display?.identity.photo?.url ?? null,
      display,
    },
    recent: (card?.lastScans ?? []).map(
      ({ scanId, at, actionLabel, outcome: kind, scannerName }) => ({
        scanId,
        at,
        actionLabel,
        outcome: kind,
        scannerName,
      }),
    ),
  };
}
