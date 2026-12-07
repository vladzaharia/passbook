import { PRACTICE_BADGE } from '../../../shared/copy/rehearsal-surfaces.ts';
import { cn } from '../../lib/cn.ts';
import { usePracticeItems } from './practice-query.ts';
import './rehearsal.css';

/**
 * Marks a list row the person made in Rehearsal. A list passes its org and the row's id; the badge
 * shows when that id is among the person's practice items. Nothing shows while the list loads.
 */
export function PracticeBadge({
  orgId,
  id,
  className,
}: {
  orgId: string | undefined;
  id: string;
  className?: string;
}) {
  const items = usePracticeItems(orgId);
  if (!items.data?.items.some((i) => i.id === id)) return null;
  return (
    <span
      data-rehearsal
      className={cn(
        'inline-flex h-5 items-center rounded-full bg-accent-subtle px-2 text-xs font-medium text-accent-fg',
        className,
      )}
    >
      {PRACTICE_BADGE.label}
    </span>
  );
}
