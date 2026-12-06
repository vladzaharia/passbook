import { useState } from 'react';
import { CheckingTicket, useCheckingSince } from '../ui/checking/checking-ticket.tsx';
import './reading-ticket.css';

/**
 * The reading state: a pass was read and the verdict is not in yet. The shared Checking ticket with the
 * `pass` glyph, since a guest never sees the input. `small` is the mark alone, for presets that keep
 * their own words beside it. The verdict replaces it at frame 0 through the layer handoff.
 */
export function ReadingTicket({ small = false }: { small?: boolean }) {
  const [mountedAt] = useState(() => Date.now());
  const since = useCheckingSince(true);
  return (
    <div className="mq-ticket" data-testid="mq-reading" {...(small ? { 'data-small': '' } : {})}>
      <CheckingTicket since={since ?? mountedAt} glyph="pass" surface="customer" stack={!small} />
    </div>
  );
}
