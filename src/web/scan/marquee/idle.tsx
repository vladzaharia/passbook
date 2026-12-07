import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { Buddy } from '../../ui/art/index.ts';
import { sleep } from '../buddy/sleep.tsx';
import { CustomerBuddy } from '../live/customer-buddy.tsx';
import type { LayerContent } from './content.ts';

/**
 * The idle Buddy: awake and waving, asleep once the screen settles to attract. The sleeping pose is
 * a different element, so it mounts only while asleep and is gone on the render a verdict starts.
 */
export function IdleBuddy({ c, className }: { c: LayerContent; className?: string }) {
  return c.asleep ? (
    <Buddy {...sleep} className={className} size="xl-scan" />
  ) : (
    <CustomerBuddy className={className} status="ready" replay={c.replay} />
  );
}

/** "Back soon": neutral, Buddy asleep, no data, no cue, and the screen does not dim. */
export function PausedBody() {
  return (
    <div className="bdy" data-testid="mq-paused">
      <div className="tx">
        <h1 className="hl">{CUSTOMER_COPY.backSoon}</h1>
      </div>
      <div aria-hidden="true" className="cstage-buddy">
        <Buddy {...sleep} className="cstage-buddy-art" size="xl-scan" />
      </div>
    </div>
  );
}
