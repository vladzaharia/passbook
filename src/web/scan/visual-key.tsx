/** The key overlay scenarios of the visual gallery (`?visual=1&surface=key&case=`). */
import { useState } from 'react';
import { ScanAppView } from './app.tsx';
import { initialState } from './machine/initial-state.ts';
import { staticStore } from './machine/static-store.ts';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import { KeyOverlay } from './tag-job/ui/key-overlay.tsx';
import {
  KEY_SCENARIOS,
  type KeyScenario,
  keyStates,
  readBacks,
} from './tag-job/ui/key-scenarios.ts';
import { BarControls } from './ui/bar-controls.tsx';
import { barControlsOf } from './ui/input-controls.ts';

const noop = () => undefined;
const barControls = barControlsOf({
  hasCamera: true,
  camera: 'live',
  nfc: { enabled: true, device: 'continuous' },
  reader: { paired: true },
  type: true,
});

export type { KeyScenario };
export { KEY_SCENARIOS };

export function KeyVisual({ scenario }: { scenario: KeyScenario }) {
  const [store] = useState(() => staticStore(initialState(Date.now()), Date.now()));
  return (
    <ScanStoreContext.Provider value={store}>
      <ScanAppView
        screen={{ s: 'loop' }}
        capsule={{
          name: 'Front desk',
          orgName: 'Northwind HQ',
          state: scenario === 'done' ? 'ready' : 'keying',
        }}
        controls={
          <BarControls
            controls={barControls}
            nfcOn
            reading={false}
            onCamera={noop}
            onNfc={noop}
            onType={noop}
            onReader={noop}
          />
        }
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
