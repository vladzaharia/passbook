/** Call manager in the input bar (`?visual=1&surface=callmanager&case=`): each status, the tab under a result, the sheet. */
import { useState } from 'react';
import type { CallManagerHandle, CallStatus } from './help/use-call-manager.ts';
import { fixtureOutcome } from './machine/fixture-data.test-support.ts';
import { ScanPreviewScreen } from './preview-screen.tsx';
import { BarControls } from './ui/bar-controls.tsx';
import { CallManager } from './ui/call-manager.tsx';
import { MenuTrigger } from './ui/capsule.tsx';
import { barControlsOf } from './ui/input-controls.ts';
import { lookFromUrl, recentRows } from './visual-handheld.ts';

const CALL_CASES = ['idle', 'waiting', 'claimed', 'none', 'result', 'sheet'] as const;
type CallCase = (typeof CALL_CASES)[number];

const STATUS: Record<CallCase, CallStatus> = {
  idle: 'idle',
  waiting: 'waiting',
  claimed: 'claimed',
  none: 'none',
  result: 'claimed',
  sheet: 'waiting',
};

const FACTS = {
  hasCamera: true,
  camera: 'live',
  nfc: { enabled: true, device: 'continuous' },
  reader: { paired: true },
  type: true,
} as const;

export function CallManagerVisual({ scenario }: { scenario: CallCase }) {
  const [status, setStatus] = useState<CallStatus>(STATUS[scenario]);
  const [since] = useState(() => Date.now() - 42_000);
  const noop = () => undefined;
  const handle: CallManagerHandle = {
    status,
    name: status === 'claimed' ? 'Maya R.' : undefined,
    raisedAt: status === 'idle' ? null : since,
    busy: false,
    off: false,
    call: () => setStatus('waiting'),
    cancel: async () => {
      setStatus('idle');
      return true;
    },
    note: async () => true,
  };
  return (
    <ScanPreviewScreen
      outcome={scenario === 'result' ? fixtureOutcome('ok') : null}
      strip={null}
      recent={recentRows(false)}
      menu={<MenuTrigger />}
      look={lookFromUrl()}
      controls={
        <BarControls
          controls={barControlsOf(FACTS)}
          nfcOn
          reading={false}
          onCamera={noop}
          onNfc={noop}
          onType={noop}
          onReader={noop}
        />
      }
      callManager={<CallManager {...handle} defaultSheet={scenario === 'sheet'} />}
    />
  );
}

export const callCase = (params: URLSearchParams): CallCase => {
  const c = params.get('case');
  return CALL_CASES.find((x) => x === c) ?? 'idle';
};
