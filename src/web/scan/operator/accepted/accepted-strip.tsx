import { ACCEPTED_COPY } from '../../accepted/copy.ts';

/** The stack's place while the feed loads or when it failed: a quiet strip, no spinner. A failure retries on a press. */
export function AcceptedStrip({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const cls = 'op-accepted-stack op-accepted-strip';
  if (failed)
    return (
      <button
        type="button"
        className={cls}
        data-testid="op-accepted-strip"
        title={ACCEPTED_COPY.retry}
        onClick={onRetry}
      >
        {ACCEPTED_COPY.failed}
      </button>
    );
  return (
    <div className={cls} data-testid="op-accepted-strip" role="status" aria-busy="true">
      {ACCEPTED_COPY.loading}
    </div>
  );
}
