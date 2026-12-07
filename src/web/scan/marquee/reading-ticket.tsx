import { useContext, useState } from 'react';
import { CheckingTicket } from '../ui/checking/checking-ticket.tsx';
import { ReadingClockContext } from './reading-clock.ts';
import './reading-ticket.css';

/**
 * The reading state: a pass was read and the verdict is not in yet. The shared Checking ticket with the
 * `pass` glyph, since a guest never sees the input. `small` is the mark alone, for presets that keep
 * their own words beside it. The screen supplies the clock; the verdict takes over through the shared hand-off.
 */
export function ReadingTicket({ small = false }: { small?: boolean }) {
  const clock = useContext(ReadingClockContext);
  const [mountedAt] = useState(() => Date.now());
  return (
    <div className="mq-ticket" data-testid="mq-reading" {...(small ? { 'data-small': '' } : {})}>
      <CheckingTicket
        since={clock?.since ?? mountedAt}
        glyph="pass"
        surface="customer"
        stack={!small}
        bare={small}
        offline={clock?.offline ?? false}
        {...(clock ? { now: clock.now } : {})}
      />
    </div>
  );
}
