import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';

/** "Back soon": neutral, no data, no cue, and the screen does not dim. Buddy sleeps on the seat. */
export function PausedBody() {
  return (
    <div className="bdy" data-testid="mq-paused">
      <div className="tx">
        <h1 className="hl">{CUSTOMER_COPY.backSoon}</h1>
      </div>
    </div>
  );
}
