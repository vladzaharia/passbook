/** The key overlay scenarios of the visual gallery (`?visual=1&surface=key&case=`). */
import { useState } from 'react';
import type { ScanTagJob } from '../../shared/contracts/nfc-tag-jobs.ts';
import { ScanAppView } from './app.tsx';
import { initialState } from './machine/initial-state.ts';
import { staticStore } from './machine/static-store.ts';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import { INITIAL, type RunnerState } from './tag-job/runner-types.ts';
import { KeyOverlay } from './tag-job/ui/key-overlay.tsx';
import type { ReadBackStep } from './tag-job/ui/key-view.ts';

const noop = () => undefined;
const JOB = {
  id: '01900000-0000-7000-8000-0000000000cc',
  kind: 'key',
  state: 'active',
  passTitle: null,
  tagHint: null,
  holderInitials: null,
  binding: null,
  lock: 'none',
  targetCount: 10,
  doneCount: 2,
  requestedByName: null,
  expiresAt: 4_102_444_800_000,
  takeOver: false,
} as unknown as ScanTagJob;

const at = (over: Partial<RunnerState>): RunnerState => ({ ...INITIAL, job: JOB, ...over });
const failed = (code: RunnerState['code'], more: Partial<RunnerState> = {}): RunnerState =>
  at({ phase: 'failed', code, reason: 'failed', canRetry: true, canNext: true, ...more });

export const KEY_SCENARIOS = [
  'keying',
  'holding',
  'lift-android',
  'lift-usb',
  'lost',
  'hold-unverified',
  'hold-uid-mismatch',
  'hold-intent-mismatch',
  'hold-expired',
  'session-not-read',
  'count-mismatch',
  'refused',
  'done',
] as const;
export type KeyScenario = (typeof KEY_SCENARIOS)[number];

export const keyStates: Record<KeyScenario, RunnerState> = {
  keying: at({ phase: 'waitingTag' }),
  holding: at({ phase: 'holding' }),
  'lift-android': at({ phase: 'holding' }),
  'lift-usb': at({ phase: 'holding' }),
  lost: failed(null, { reason: 'moved' }),
  'hold-unverified': failed('HOLD_UNVERIFIED'),
  'hold-uid-mismatch': failed('HOLD_UID_MISMATCH'),
  'hold-intent-mismatch': failed('HOLD_INTENT_MISMATCH'),
  'hold-expired': failed('HOLD_EXPIRED'),
  'session-not-read': failed('SESSION_NOT_READ'),
  'count-mismatch': failed('TAG_JOB_COUNT_MISMATCH', { canRetry: false, canNext: false }),
  refused: failed('TAG_NOT_BLANK', { canRetry: false }),
  done: at({ phase: 'done', job: { ...JOB, doneCount: 10, state: 'done' } as ScanTagJob }),
};

const readBacks: Partial<Record<KeyScenario, ReadBackStep>> = {
  'lift-android': { transport: 'builtin', ios: false },
  'lift-usb': { transport: 'usb', ios: false },
};

export function KeyVisual({ scenario }: { scenario: KeyScenario }) {
  const [store] = useState(() => staticStore(initialState(Date.now()), Date.now()));
  return (
    <ScanStoreContext.Provider value={store}>
      <ScanAppView
        screen={{ s: 'loop' }}
        capsule={{ name: 'Front desk', orgName: 'Northwind HQ', state: 'scanning' }}
        camera={<div className="scan-visual-camera" />}
        card={
          <KeyOverlay
            state={keyStates[scenario]}
            {...(readBacks[scenario] ? { readBack: readBacks[scenario] } : {})}
            on={{ tryAgain: noop, nextTag: noop, cancel: noop, dismiss: noop }}
          />
        }
      />
    </ScanStoreContext.Provider>
  );
}
