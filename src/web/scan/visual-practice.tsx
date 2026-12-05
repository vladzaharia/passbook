/** The staff-training coach states of the visual gallery (`?visual=1&surface=practice&case=`). */
import { useState } from 'react';
import { PRESET_COPY } from '../../shared/copy/scan-practice.ts';
import { Buddy } from '../ui/art/buddy.tsx';
import { ScanAppView } from './app.tsx';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { stepsFor } from './practice/steps.ts';
import { Coach } from './practice-ui/coach.tsx';
import { useShowMe } from './practice-ui/coach-ring.tsx';
import { COACH_EXTRA_COPY } from './practice-ui/copy.ts';
import { Finish } from './practice-ui/finish.tsx';
import { FirstRealNote } from './practice-ui/first-real-note.tsx';
import { FIXTURE_KIT, snapshotAt } from './practice-ui/fixtures.test-support.ts';
import { HeldCoach } from './practice-ui/held-coach.tsx';
import { Intro } from './practice-ui/intro.tsx';
import { NoPrintout } from './practice-ui/no-printout.tsx';
import { StartExtra } from './practice-ui/start-extra.tsx';
import { coachView } from './practice-ui/view.ts';
import { ApprovalTray } from './result/approval-tray.tsx';
import { CameraLayer } from './ui/camera-layer.tsx';
import { DoorDock } from './ui/door-dock.tsx';
import { useStaticStore } from './visual-tags.tsx';

export const PRACTICE_CASES = [
  'start',
  'guide',
  'verdict',
  'your-call',
  'read',
  'your-turn',
  'intro',
  'finish',
  'resume',
  'no-printout',
  'live',
  'note',
  'approval-start',
  'approval-intro',
  'approval-ask',
  'approval-pin',
  'approval-call',
  'approval-read',
] as const;
export type PracticeCase = (typeof PRACTICE_CASES)[number];

const STEP: Partial<Record<PracticeCase, number>> = {
  start: 1,
  guide: 2,
  verdict: 2,
  'your-call': 6,
  read: 11,
  'your-turn': 12,
};
/** The approval round's steps, 1-based. */
const APPROVAL_STEP: Partial<Record<PracticeCase, number>> = {
  'approval-ask': 1,
  'approval-pin': 2,
  'approval-call': 3,
  'approval-read': 4,
};
const MANAGERS = [
  { id: 'm1', name: 'Maya Ruiz', role: 'manager' as const },
  { id: 'm2', name: 'Sam Okafor', role: 'manager' as const },
];
const noop = () => undefined;

export function PracticeVisual({ scenario }: { scenario: PracticeCase }) {
  const store = useStaticStore();
  const [runtime] = useState(
    () =>
      ({
        store,
        camera: { hasTorch: () => false, toggleTorch: async () => false },
      }) as unknown as ScanRuntime,
  );
  const a = APPROVAL_STEP[scenario];
  const n = a ?? STEP[scenario];
  const snap = snapshotAt(
    n ?? 1,
    scenario === 'live' ? 'live' : 'test',
    a ? 'approval' : 'scanner',
  );
  const view = n
    ? coachView(snap, a ? COACH_EXTRA_COPY.approvalScenario : PRESET_COPY.gym.scanner, 5)
    : null;
  const started = scenario !== 'resume' && scenario !== 'live' && scenario !== 'approval-start';
  useShowMe(view?.beats.find((b) => !b.done)?.action ?? null);
  const noteReason = 'not_found';
  const coach = (compact: boolean) =>
    view ? (
      <Coach view={view} kit={FIXTURE_KIT} compact={compact} onNext={noop} onMenu={noop} />
    ) : null;
  return (
    <ScanStoreContext.Provider value={store}>
      <ScanAppView
        screen={
          started
            ? { s: 'loop' }
            : {
                s: 'start',
                scannerName: 'West entrance',
                orgName: 'Northwind Live',
                state: 'ready',
                extra: (
                  <StartExtra
                    ready
                    snap={
                      scenario === 'resume'
                        ? {
                            ...snap,
                            continueAt: { round: 'scanner', stepNumber: 5, stepCount: 11 },
                          }
                        : snap
                    }
                    onOffer={noop}
                    onContinue={noop}
                    approval={{ onOffer: noop }}
                  />
                ),
              }
        }
        capsule={{
          name: 'West entrance',
          orgName: 'Northwind Live',
          state: 'scanning',
          chips: view ? <span className="scan-practice-pill">Practice</span> : null,
        }}
        camera={
          <CameraLayer
            videoRef={{ current: null }}
            status="live"
            checking={false}
            result={false}
            reader={false}
            out={false}
          />
        }
        buddy={<Buddy scene="scan" size="xl-scan" mood="flat" immediate />}
        strip={null}
        dockRow={
          <>
            {view ? (
              scenario === 'approval-pin' ? (
                <HeldCoach view={view}>{coach(true)}</HeldCoach>
              ) : (
                coach(scenario === 'verdict')
              )
            ) : scenario === 'note' ? (
              <FirstRealNote reason={noteReason} onDismiss={noop} />
            ) : null}
            <DoorDock outcome={null} runtime={runtime} open={noop} onError={noop} handheld />
          </>
        }
      />
      {scenario === 'intro' ? (
        <Intro
          stepIds={stepsFor('round', 'scanner')}
          onStart={noop}
          onClose={noop}
          onNoPrintout={noop}
        />
      ) : null}
      {scenario === 'approval-intro' ? (
        <Intro
          round="approval"
          stepIds={stepsFor('round', 'approval')}
          onStart={noop}
          onClose={noop}
          onNoPrintout={noop}
        />
      ) : null}
      {scenario === 'approval-pin' ? (
        <ApprovalTray
          action="Late entry"
          who="Casey Doyle · Practice pass"
          managers={MANAGERS}
          code={false}
          desk={false}
          busy={false}
          onApprove={noop}
          onCancel={noop}
        />
      ) : null}
      {scenario === 'finish' ? <Finish onDone={noop} onOneMore={noop} /> : null}
      {scenario === 'no-printout' ? <NoPrintout kit={FIXTURE_KIT} onClose={noop} /> : null}
    </ScanStoreContext.Provider>
  );
}
