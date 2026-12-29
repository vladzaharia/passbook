import type { MachineEvent } from '../machine/access-events.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { ActionButton } from '../ui/action-button.tsx';
import './ticket-choice.css';

export function TicketChoice({
  tickets,
  dispatch,
  online,
}: {
  tickets: NonNullable<ScanOutcome['tickets']>;
  dispatch: (event: MachineEvent) => void;
  online: boolean;
}) {
  return (
    <section className="scan-ticket-choice" data-testid="scan-result" aria-label="Choose a seat">
      <h2>Choose a seat</h2>
      {tickets.map(({ seat, ticketProof }) => (
        <ActionButton
          key={seat}
          disabled={!online}
          onClick={() => dispatch({ type: 'ticket.confirm', ticketProof })}
        >
          Check in seat {seat}
        </ActionButton>
      ))}
    </section>
  );
}
