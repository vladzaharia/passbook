import { defaultNfcReaderSettings } from '../../shared/contracts/nfc-reader.ts';
import type { KioskView } from '../../shared/contracts/scan-kiosk.ts';
import { CONFIG, fresh, T0 } from './kiosk/fixtures.test-support.ts';
import { KioskStage } from './kiosk/screens/kiosk-stage.tsx';
import type { KioskState } from './kiosk/types.ts';

const view = (v: KioskView): KioskState => ({
  ...fresh(),
  screen: { s: 'view', view: v, since: T0, picked: [], via: 'pass' },
});

/** Every K10a screen, from a core state. */
export const KIOSK_CASES: Record<string, () => KioskState> = {
  attract: () => fresh(),
  nfc: () => fresh({ ...CONFIG, nfcReader: { ...defaultNfcReaderSettings('kiosk'), use: true } }),
  few: () =>
    fresh({
      ...CONFIG,
      entries: { pass: true, findMe: false, code: true, walkIn: false, leaving: false },
    }),
  checking: () => ({
    ...fresh(),
    screen: { s: 'checking', source: 'pass', since: T0, visible: true },
  }),
  welcome: () => view({ screen: 'welcome', greet: 'Maya', card: { band: 'in' } }),
  reward: () =>
    view({ screen: 'welcome', greet: 'Maya', card: { band: 'in' }, reward: { ready: true } }),
  goodbye: () => view({ screen: 'goodbye', greet: 'Maya', card: { band: 'out' } }),
  'see-desk': () => view({ screen: 'see_desk' }),
  locked: () => view({ screen: 'locked' }),
  closed: () => ({ ...fresh(), halt: 'closed' }),
  paused: () => ({ ...fresh(), halt: 'paused' }),
  offline: () => ({ ...fresh(), net: { online: false, since: T0 }, now: T0 + 2000 }),
  'offline-desk': () => ({ ...fresh(), net: { online: false, since: T0 }, now: T0 + 20_000 }),
  idle: () => ({ ...fresh(), idle: { lastInputAt: T0 - 22_000, warning: true }, now: T0 }),
};

const noop = () => undefined;
const controller = { dispatch: noop, read: noop };

export function KioskVisual({ name }: { name: string }) {
  const state = (KIOSK_CASES[name] ?? KIOSK_CASES.attract)?.() ?? fresh();
  return (
    <KioskStage
      state={state}
      controller={controller}
      brand={{ name: 'Rain City Fit', logoUrl: null }}
      panels={{ lookup: true, code: true, walkin: true, help: true }}
    />
  );
}
