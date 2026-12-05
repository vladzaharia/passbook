import { useContext } from 'react';
import './desk-practice.css';
import { DeskViewContext } from '../../practice-ui/desk-signal.tsx';
import { useCurrentInputMode } from './input-mode.ts';

/**
 * The practice coach, one instance at a time: under the list, or under the record when the record
 * is the one pane showing (compact). Renders nothing when no Desk practice is running.
 */
export function DeskCoachSlot({
  where,
  recordFront,
}: {
  where: 'list' | 'record';
  recordFront: boolean;
}) {
  const { coach } = useContext(DeskViewContext);
  const node = coach(useCurrentInputMode());
  return node && (where === 'record') === recordFront ? (
    <div className="op-coach-slot">{node}</div>
  ) : null;
}
