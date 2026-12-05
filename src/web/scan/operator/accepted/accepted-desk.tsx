import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { useCurrentInputMode } from '../workspace/input-mode.ts';
import type { CurrentTemplate } from './accepted-model.ts';
import { AcceptedPanel } from './accepted-panel.tsx';
import { AcceptedStack } from './accepted-stack.tsx';
import { AcceptedStrip } from './accepted-strip.tsx';
import { useAccepted } from './use-accepted.ts';
import { useAcceptedPasses } from './use-accepted-passes.ts';
import './accepted.css';

const NONE: never[] = [];

/** The Desk's accepted passes: the wallet stack at the corner of the body, and its panel above it. */
export function AcceptedDesk({
  session,
  current,
}: {
  session: ScanSession;
  current: CurrentTemplate | null;
}) {
  const state = useAcceptedPasses(session);
  const keys = useCurrentInputMode() === 'keys';
  const a = useAccepted({ passes: state.status === 'ready' ? state.passes : NONE, current, keys });
  if (state.status !== 'ready') return <AcceptedStrip failed={state.status === 'error'} />;
  if (!a.pass) return null;
  const at = a.ordered.indexOf(a.pass);
  return (
    <>
      {a.open ? (
        <AcceptedPanel
          pass={a.pass}
          position={at + 1}
          total={a.ordered.length}
          isThis={a.pass.id === a.thisId}
          kind={a.kind}
          onKind={a.choose}
          onStep={a.step}
          onClose={a.close}
          focusIn={a.focusIn}
        />
      ) : null}
      <AcceptedStack
        count={a.ordered.length}
        hasThis={a.thisId !== null}
        open={a.open}
        onOpen={(el, byKey) => (a.open ? a.close() : a.show(0, el, byKey))}
      />
    </>
  );
}
