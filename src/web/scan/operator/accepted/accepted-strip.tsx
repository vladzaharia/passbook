import { ACCEPTED_COPY } from './accepted-copy.ts';

/** The stack's place while the feed loads or when it failed: a quiet, inert strip, no spinner. */
export function AcceptedStrip({ failed }: { failed: boolean }) {
  return (
    <div
      className="op-accepted-stack op-accepted-strip"
      data-testid="op-accepted-strip"
      role="status"
      aria-busy={!failed}
    >
      {failed ? ACCEPTED_COPY.failed : ACCEPTED_COPY.loading}
    </div>
  );
}
