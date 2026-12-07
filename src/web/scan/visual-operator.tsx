/** The operator workspace of the visual gallery (`?visual=1&surface=operator&case=idle|search|record|problems|empty|refusal`). */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { installAccepted } from './accepted/demo-source.ts';
import { sessionFixture } from './boot/session.test-support.ts';
import { WedgeFieldsContext } from './input/wedge-field.tsx';
import { createWedgeSource, WedgeFields } from './input/wedge-source.ts';
import { fixtureCounts } from './machine/fixture-data.test-support.ts';
import { fakeClock, fakeDeps } from './machine/store.test-support.ts';
import { createScanStore } from './machine/store.ts';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import { OperatorWorkspace } from './operator/workspace/workspace.tsx';
import type { ScanRuntime } from './platform/runtime.ts';
import { apiFor, ID, LINKED, MIN, NOW, ROWS } from './visual-operator-api.ts';
import { FLOOR_CASES } from './visual-operator-floor.ts';
import { galleryState, IDENTIFY_CASES, identifyLater } from './visual-operator-identify.ts';
import { GALLERY_NOW, RECORD_CASES, recordState } from './visual-operator-record.ts';
import { recordSession } from './visual-operator-session.ts';

export const OPERATOR_CASES = [
  'idle',
  'linked',
  'search',
  'record',
  'problems',
  'empty',
  'offline',
  'refusal',
  'blurred',
  ...RECORD_CASES,
  ...FLOOR_CASES,
  ...IDENTIFY_CASES,
] as const;
export type OperatorCase = (typeof OPERATOR_CASES)[number];

const pinnedInput = () => new URLSearchParams(window.location.search).get('input') ?? 'auto';

const TEMPLATES = ['Members', 'Coffee card', 'Guests', 'Staff'];

function sessionOf(scenario: string): ScanSession {
  const base = sessionFixture({
    staff: { id: ID, name: 'Theo B.', role: 'desk' },
    templates: TEMPLATES.map((name, i) => ({
      id: `${ID}-t${i}`,
      name,
      style: 'storeCard',
      formats: [],
      actions: [],
    })),
    counts: {
      ...fixtureCounts(),
      today: 184,
      place: { name: 'Northside Gym', inNow: 42, capacity: 60 },
    },
  });
  const scanner = base.scanner;
  return {
    ...base,
    ...(scenario === 'linked' ? { linked: LINKED } : {}),
    scanner: scanner
      ? {
          ...scanner,
          name: 'Front desk',
          orgName: 'Northside Gym',
          timeZone: 'America/New_York',
          settings: { ...scanner.settings, lookup: true },
        }
      : null,
    workspace: {
      session: {
        id: ID,
        orgId: ID,
        orgName: 'Northside Gym',
        mode: 'live',
        name: 'Front desk',
        status: 'active',
        timeZone: 'America/New_York',
        window: { open: true, by: 'hours', opensAt: null, closesAt: NOW + 4 * 60 * MIN },
      },
      device: { effectiveSurface: 'operator', input: pinnedInput() },
    },
  } as unknown as ScanSession;
}

const setNative = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

export function OperatorVisual({
  scenario,
  menu = null,
}: {
  scenario: OperatorCase;
  menu?: ReactNode;
}) {
  const session = useMemo(() => recordSession(sessionOf(scenario), scenario), [scenario]);
  // Until the SK22 feed lands the app has no source: the gallery installs the fixture one.
  useState(() => installAccepted(TEMPLATES));
  const api = useMemo(() => apiFor(scenario === 'empty' ? [] : ROWS, scenario), [scenario]);
  const store = useMemo(
    () =>
      createScanStore(fakeDeps(fakeClock(GALLERY_NOW)).deps, galleryState(scenario, recordState)),
    [scenario],
  );
  const fields = useMemo(() => new WedgeFields(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const runtime = useMemo(
    () =>
      ({
        emit: () => undefined,
        checkIn: () => undefined,
        camera: { start: () => undefined, stop: () => undefined },
        tapCamera: () => undefined,
        closeCamera: () => undefined,
        fields,
      }) as unknown as ScanRuntime,
    [fields],
  );
  // The real wedge source, so a reader's burst is a scan here as it is on a device.
  useEffect(
    () =>
      createWedgeSource({
        fields,
        clock: {
          now: () => Date.now(),
          setTimeout: (fn, ms) => window.setTimeout(fn, ms),
          clearTimeout: (handle) => window.clearTimeout(handle as number),
        },
      }).start(() => undefined),
    [fields],
  );
  useEffect(() => {
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const field = () => document.querySelector<HTMLInputElement>('[data-operator-search]');
    if (scenario === 'search' || scenario === 'record')
      later(() => {
        const input = field();
        if (!input) return;
        input.focus();
        setNative(input, 'mar');
      }, 150);
    if (scenario === 'record')
      later(() => document.querySelector<HTMLElement>('[data-testid="op-result"]')?.click(), 900);
    identifyLater(scenario, later);
    if (scenario === 'problems')
      later(() => document.querySelector<HTMLElement>('#op-tab-problems')?.click(), 150);
    if (scenario === 'inside')
      later(() => document.querySelector<HTMLElement>('#op-tab-inside')?.click(), 150);
    if (scenario === 'rollcall-record')
      later(
        () =>
          document
            .querySelector<HTMLElement>('[data-testid="roll-call-row"] .op-row-main')
            ?.click(),
        700,
      );
    return () => {
      for (const t of timers) clearTimeout(t);
    };
  }, [scenario]);
  return (
    <ScanStoreContext.Provider value={store}>
      <WedgeFieldsContext.Provider value={fields}>
        <OperatorWorkspace
          api={api}
          runtime={runtime}
          session={session}
          counts={session.counts}
          branding={null}
          logoUrl={null}
          modeLabel="Operator"
          chips={null}
          testing={null}
          menu={menu}
          scanCard={null}
          announcement={null}
          onTitle={() => undefined}
          live={false}
          videoRef={videoRef}
        />
      </WedgeFieldsContext.Provider>
    </ScanStoreContext.Provider>
  );
}
