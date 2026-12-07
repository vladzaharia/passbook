import type { ComponentProps, ReactNode } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { Button } from '../ui/button.tsx';
import type { ScanApi } from './api/scan-api.ts';
import type { ScanOutcome } from './machine/types.ts';
import type { useScanMachine } from './machine/use-scan-machine.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { canAddPhoto } from './result/add-photo.tsx';
import type { PassInspection } from './result/pass-inspector.tsx';
import { VerdictCard } from './result/verdict-card.tsx';
import { CheckingSlot } from './ui/checking/checking-slot.tsx';
import { UI_COPY } from './ui/copy.ts';
import { Stage } from './ui/stage.tsx';

type Machine = ReturnType<typeof useScanMachine>;

/** What the loop shows in the card slot: the block, a tag card, the verdict, or the pause. */
export function loopCard({
  m,
  session,
  api,
  runtime,
  tagCard,
  result,
  handheld,
  desk,
  approvedBy,
  leave,
  setPass,
  lookCard,
}: {
  m: Machine;
  session: ScanSession;
  api: ScanApi;
  runtime: ScanRuntime;
  tagCard: ReactNode;
  result: ScanOutcome | null;
  handheld: boolean;
  desk: ComponentProps<typeof VerdictCard>['desk'];
  approvedBy: ComponentProps<typeof VerdictCard>['approvedBy'];
  leave: () => void;
  setPass: (pass: PassInspection) => void;
  /** Look up's card (the record, no match, offline status or a failed look). */
  lookCard?: ReactNode;
}): ReactNode {
  const { state: s, dispatch, now } = m;
  const l = s.loop;
  if (s.block)
    return (
      <Stage
        kind="blocked"
        title="Scanner unavailable"
        line="Pair this device again."
        testId="scan-block"
        action={<Button onClick={leave}>Pair again</Button>}
      />
    );
  if (tagCard) return tagCard;
  if (result && s.card)
    return (
      <VerdictCard
        key={s.card.id}
        outcome={result}
        density={handheld ? 'glance' : 'full'}
        onPass={(card, outcome) => {
          setPass({ outcome, card, live: true, ...('input' in l ? { input: l.input } : {}) });
          dispatch({ type: 'overlay', open: 'settings' });
        }}
        phase={s.card.phase}
        clock={now}
        eventNote={session.event?.note}
        holdMs={l.s === 'verdict' && l.closeAt ? Math.max(0, l.closeAt - l.since) : null}
        onAction={(actionId) => dispatch({ type: 'pick', actionId })}
        onGroup={() => dispatch({ type: 'group' })}
        desk={desk}
        approvedBy={approvedBy}
        addPhoto={canAddPhoto(session) ? api : undefined}
        tagRead={'input' in l && Boolean(l.input.tag)}
      />
    );
  if (lookCard) return lookCard;
  if (l.s === 'checking') return <CheckingSlot since={l.since} input={l.input} />;
  if (l.s === 'paused')
    return (
      <Stage
        kind="paused"
        title={UI_COPY.paused}
        action={<Button onClick={runtime.resume}>{UI_COPY.resume}</Button>}
      />
    );
  return null;
}
