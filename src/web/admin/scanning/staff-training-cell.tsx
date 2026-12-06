import type { TrainingRoundStatus } from '@/shared/contracts/scan-training-progress.ts';
import { STAFF_TRAINING_COPY as C } from '@/shared/copy/scan-practice-staff.ts';
import { formatShortDateIn } from '@/web/lib/format.ts';
import { ROUND_LABEL } from './staff-training.ts';
import './staff-training.css';

function chipState(
  r: TrainingRoundStatus,
  zone: string,
): { text: string; tone: 'done' | 'part' | 'none' } {
  if (r.signedOff)
    return {
      text: [C.signedOff, r.signedOff.byName, formatShortDateIn(r.signedOff.at, zone)]
        .filter(Boolean)
        .join(' · '),
      tone: 'done',
    };
  if (r.state === 'practised')
    return {
      text: r.practisedAt
        ? `${C.practised} · ${formatShortDateIn(r.practisedAt, zone)}`
        : C.practised,
      tone: 'part',
    };
  return { text: r.state === 'in_progress' ? C.inProgress : C.notStarted, tone: 'none' };
}

/** One chip per round the person needs: the round, then its state in words. Dates are in the org zone. */
export function StaffTrainingCell({
  rounds,
  zone,
}: {
  rounds: readonly TrainingRoundStatus[];
  zone: string;
}) {
  if (rounds.length === 0) return <span className="wl-trn-none">{C.none}</span>;
  return (
    <ul className="wl-trn" aria-label={C.head}>
      {rounds.map((r) => {
        const { text, tone } = chipState(r, zone);
        return (
          <li key={r.round} className="wl-trn-chip" data-tone={tone}>
            <b>{ROUND_LABEL[r.round]}</b>
            <span>{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
