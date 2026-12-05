/** Accepted passes in the visual gallery (`?visual=1&surface=accepted&case=`); width picks phone or tablet. */
import { useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { PHONE, useMediaQuery } from '../lib/media.ts';
import type { FormsData } from '../pass-forms/index.ts';
import { Buddy } from '../ui/art/buddy.tsx';
import fixture from './accepted/forms-fixture.json' with { type: 'json' };
import { formsOf } from './accepted/model.ts';
import { type AcceptedSource, setAcceptedSource } from './accepted/source.ts';
import { useAccepted } from './accepted/use-accepted.tsx';
import { ScanAppView } from './app.tsx';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { CameraLayer } from './ui/camera-layer.tsx';
import { DoorDock } from './ui/door-dock.tsx';
import { useStaticStore } from './visual-tags.tsx';

export const ACCEPTED_CASES = ['start', 'closed', 'open', 'one', 'error'] as const;
export type AcceptedCase = (typeof ACCEPTED_CASES)[number];

const NAMES = ['Day pass', 'Season pass', 'Guest pass'];
const noop = () => undefined;

/** The pass-forms fixture, built once in node and stored as JSON: the browser cannot run the blueprint build. */
const forms = (): FormsData =>
  JSON.parse(JSON.stringify(fixture), (_k, v) =>
    v && typeof v === 'object' && '$date' in v ? new Date(v.$date) : v,
  );

const fixtureSource = (names: string[], fail: boolean): AcceptedSource => ({
  load: async () => {
    if (fail) throw new Error('offline');
    const data = forms();
    return names.map((name, i) => ({ id: `t${i}`, name, forms: formsOf(data), data }));
  },
});

export function AcceptedVisual({ scenario }: { scenario: AcceptedCase }) {
  const store = useStaticStore();
  const phone = useMediaQuery(PHONE);
  const [runtime] = useState(
    () =>
      ({
        store,
        camera: { hasTorch: () => true, toggleTorch: async () => false },
      }) as unknown as ScanRuntime,
  );
  const names = scenario === 'one' ? NAMES.slice(0, 1) : NAMES;
  const session = {
    templates: names.map((name, i) => ({ id: `t${i}`, name })),
  } as unknown as ScanSession;
  useState(() => setAcceptedSource(fixtureSource(names, scenario === 'error')));
  const acc = useAccepted({
    session,
    handheld: true,
    phone,
    started: scenario !== 'start',
    verdict: false,
    initialOpen: scenario === 'open' || scenario === 'one' || scenario === 'error',
  });
  return (
    <ScanStoreContext.Provider value={store}>
      <ScanAppView
        screen={
          scenario === 'start'
            ? {
                s: 'start',
                scannerName: 'West entrance',
                orgName: 'Northwind Live',
                state: 'ready',
                templates: names,
                ...acc.start,
              }
            : { s: 'loop' }
        }
        capsule={{ name: 'West entrance', orgName: 'Northwind Live', state: 'scanning' }}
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
          <DoorDock
            outcome={null}
            runtime={runtime}
            open={noop}
            onError={noop}
            handheld
            accepted={acc.button}
          />
        }
      />
      {acc.layer}
    </ScanStoreContext.Provider>
  );
}
