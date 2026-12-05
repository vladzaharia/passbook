import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SESSION_ENDED_COPY } from '../../../shared/copy/scan-ended.ts';
import { buttonVariants } from '../../ui/button-variants.ts';
import { pausedLine, UI_COPY } from '../ui/copy.ts';
import { ScanShell } from '../ui/scan-shell.tsx';
import { Stage } from '../ui/stage.tsx';

/** A paused or ended session's card; a manager may choose another event from an ended one. */
export function SessionStateCard({
  session,
  status,
  canManage,
  onChoose,
}: {
  session: ScanSession;
  status: string;
  canManage: boolean;
  onChoose: () => void;
}) {
  return (
    <ScanShell
      branding={session.branding}
      cardMode="boot"
      card={
        <Stage
          kind={status === 'paused' ? 'paused' : 'ended'}
          testId="scan-session-state"
          title={status === 'paused' ? UI_COPY.paused : SESSION_ENDED_COPY.title}
          line={status === 'paused' ? pausedLine(session.pausedBy) : SESSION_ENDED_COPY.line}
          {...(status !== 'paused' && canManage
            ? {
                action: (
                  <button className={buttonVariants()} type="button" onClick={onChoose}>
                    {UI_COPY.chooseEvent}
                  </button>
                ),
              }
            : {})}
        />
      }
    />
  );
}
