import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { type CurrentTemplate, matchCurrent } from '../../accepted/model.ts';
import { getAcceptedSource } from '../../accepted/source.ts';
import { useAcceptedPasses } from '../../accepted/use-accepted-passes.ts';
import { useCurrentInputMode } from '../workspace/input-mode.ts';
import { AcceptedDeskPanel } from './accepted-panel.tsx';
import { AcceptedStack } from './accepted-stack.tsx';
import { AcceptedStrip } from './accepted-strip.tsx';
import { useAccepted } from './use-accepted.ts';
import './accepted.css';

/**
 * The Desk's accepted passes: the wallet stack at the corner of the body, and its panel above it.
 * Hidden while the app has no source (until the SK22 feed lands) or the device lists no template.
 */
export function AcceptedDesk({
  session,
  current,
}: {
  session: ScanSession;
  current: CurrentTemplate | null;
}) {
  const source = getAcceptedSource();
  const on = source !== null && session.templates.length > 0;
  const { state, retry } = useAcceptedPasses(on ? source : null, true);
  const keys = useCurrentInputMode() === 'keys';
  const a = useAccepted({ keys });
  if (!on || state.status === 'idle') return null;
  if (state.status === 'loading') return <AcceptedStrip failed={false} onRetry={retry} />;
  if (state.status === 'error') return <AcceptedStrip failed onRetry={retry} />;
  const count = state.passes.length;
  if (count === 0) return null;
  return (
    <>
      {a.open ? (
        <AcceptedDeskPanel
          state={state}
          onRetry={retry}
          current={current}
          onForm={a.form}
          onClose={a.close}
          focusIn={a.focusIn}
        />
      ) : null}
      <AcceptedStack
        count={count}
        hasThis={matchCurrent(state.passes, current) !== null}
        open={a.open}
        onOpen={(el, byKey) => (a.open ? a.close() : a.show(el, byKey))}
      />
    </>
  );
}
