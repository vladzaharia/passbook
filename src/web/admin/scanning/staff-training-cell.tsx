import type { TrainingRoundStatus } from '@/shared/contracts/scan-training-progress.ts';
import { formatShortDate } from '@/web/lib/format.ts';
import { ROUND_LABEL } from './staff-training.ts';
import './staff-training.css';

export function chipState(r: TrainingRoundStatus): {
  text: string;
  tone: 'done' | 'part' | 'none';
} {
  if (r.signedOff)
    return {
      text: ['Signed off', r.signedOff.byName, formatShortDate(r.signedOff.at)]
        .filter(Boolean)
        .join(' · '),
      tone: 'done',
    };
  if (r.state === 'practised')
    return {
      text: r.practisedAt ? `Practised · ${formatShortDate(r.practisedAt)}` : 'Practised',
      tone: 'part',
    };
  return { text: r.state === 'in_progress' ? 'In progress' : 'Not started', tone: 'none' };
}

/** One chip per round the person needs: the round, then its state in words. */
export function StaffTrainingCell({ rounds }: { rounds: readonly TrainingRoundStatus[] }) {
  if (rounds.length === 0) return <span className="wl-trn-none">None</span>;
  return (
    <ul className="wl-trn" aria-label="Trained">
      {rounds.map((r) => {
        const { text, tone } = chipState(r);
        return (
          <li
            key={r.round}
            className="wl-trn-chip"
            data-tone={tone}
            title={`${ROUND_LABEL[r.round]}: ${text}`}
          >
            <b>{ROUND_LABEL[r.round]}</b>
            <span>{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
