import type { TimelineItem } from '@/web/ui/index.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';

/** The five onboarding steps as a segmented track: filled once the step has happened. */
export function BadgeTrack({ steps }: { steps: TimelineItem[] }) {
  return (
    <ol className="wl-btrack" aria-label={C.setupSteps}>
      {steps
        .filter((s) => s.id !== 'review')
        .map((s) => {
          const done = s.time !== C.notYet;
          return (
            <li key={s.id} data-on={done || undefined}>
              <i aria-hidden />
              <b>{s.title}</b>
              <span>{s.time}</span>
            </li>
          );
        })}
    </ol>
  );
}
