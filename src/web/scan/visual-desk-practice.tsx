/** The Desk practice states of the visual gallery (`?visual=1&surface=desk-practice&case=`). */
import { PRESET_COPY } from '../../shared/copy/scan-practice.ts';
import { createPracticeStore } from './practice/store.ts';
import { Coach } from './practice-ui/coach.tsx';
import { DESK_COPY, type DeskInput } from './practice-ui/desk-copy.ts';
import { DeskPracticeProvider, NO_SIGNAL } from './practice-ui/desk-signal.tsx';
import { FIXTURE_KIT } from './practice-ui/fixtures.test-support.ts';
import { StartExtra } from './practice-ui/start-extra.tsx';
import { coachView } from './practice-ui/view.ts';
import { OperatorVisual } from './visual-operator.tsx';

export const DESK_PRACTICE_CASES = ['offer', 'find', 'problems', 'your-turn'] as const;
export type DeskPracticeCase = (typeof DESK_PRACTICE_CASES)[number];

const STEP: Record<DeskPracticeCase, number> = { offer: 0, find: 1, problems: 3, 'your-turn': 7 };
const noop = () => undefined;

function snapshotAt(n: number) {
  const store = createPracticeStore({
    sync: { send: async () => undefined },
    now: () => 1_000,
    mode: 'test',
    inKit: () => true,
  });
  if (n > 0) {
    store.startRun({ round: 'desk', run: 'round' });
    for (let i = 1; i < n; i++) store.dispatch({ type: 'skip', now: 1_000 });
  }
  return store.getSnapshot();
}

export function DeskPracticeVisual({ scenario }: { scenario: DeskPracticeCase }) {
  const n = STEP[scenario];
  const snap = snapshotAt(n);
  const practice = {
    signal: NO_SIGNAL,
    replay: noop,
    coachFor: (input: DeskInput) => {
      const view = n ? coachView(snap, PRESET_COPY.gym.desk, 5, null, input) : null;
      return view ? (
        <Coach
          view={view}
          kit={FIXTURE_KIT}
          compact={false}
          onNext={noop}
          onMenu={noop}
          onLeave={view.call ? noop : undefined}
        />
      ) : null;
    },
    offer: n ? null : (
      <StartExtra
        snap={snap}
        ready
        label={DESK_COPY.offer}
        className="op-practice-offer"
        onOffer={noop}
        onContinue={noop}
      />
    ),
  };
  return (
    <DeskPracticeProvider practice={practice}>
      <OperatorVisual scenario={scenario === 'problems' ? 'problems' : 'idle'} />
    </DeskPracticeProvider>
  );
}
