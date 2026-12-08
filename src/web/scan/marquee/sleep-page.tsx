import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { Buddy } from '../../ui/art/index.ts';
import { sleepSeat } from '../buddy/sleep.tsx';
import './sleep-page.css';

/**
 * The sleep hours page (G15): black, at the brightness floor, a small Buddy asleep that steps around on
 * the burn-in drift. A tap wakes it. Not OS sleep: the screen stays on and the first scan still reads.
 */
export function SleepPage({
  shift,
  onWake,
}: {
  shift: { x: number; y: number };
  onWake: () => void;
}) {
  return (
    <div
      className="mq-sleep"
      data-testid="mq-sleep"
      role="img"
      aria-label={CUSTOMER_COPY.asleep}
      onPointerDown={onWake}
      style={{ '--mq-dx': `${shift.x}px`, '--mq-dy': `${shift.y}px` } as React.CSSProperties}
    >
      <div className="mq-sleep-seat">
        <Buddy {...sleepSeat} size="xl-scan" />
      </div>
    </div>
  );
}
