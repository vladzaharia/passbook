/** The input bar's states of the visual gallery (`?visual=1&surface=bar&case=`): each control set and each camera-off stage. */
import { useState } from 'react';
import type { CameraStatus } from './machine/types.ts';
import { ScanPreviewScreen } from './preview-screen.tsx';
import { BarControls } from './ui/bar-controls.tsx';
import { CameraLayer } from './ui/camera-layer.tsx';
import { MenuTrigger } from './ui/capsule.tsx';
import { type BarFacts, barControlsOf } from './ui/input-controls.ts';
import { lookFromUrl, recentRows } from './visual-handheld.ts';

const FULL: BarFacts = {
  hasCamera: true,
  camera: 'live',
  nfc: { enabled: true, device: 'continuous' },
  reader: { paired: true },
  type: true,
};

const CASES: Record<
  string,
  { facts: BarFacts; nfcOn?: boolean; desk?: boolean; reading?: boolean }
> = {
  all: { facts: FULL },
  'nfc-android-off': { facts: FULL, nfcOn: false },
  'nfc-ios': { facts: { ...FULL, nfc: { ...FULL.nfc, device: 'sheet' } } },
  'nfc-ios-reader-none': {
    facts: { ...FULL, nfc: { ...FULL.nfc, device: 'sheet' }, reader: { paired: false } },
  },
  'no-nfc': { facts: { ...FULL, nfc: { ...FULL.nfc, enabled: false } } },
  'no-reader': { facts: { ...FULL, reader: { paired: false } } },
  'no-camera': { facts: { ...FULL, hasCamera: false, camera: 'off' } },
  'off-off': { facts: { ...FULL, camera: 'disabled' } },
  'off-denied': { facts: { ...FULL, camera: 'blocked' } },
  'off-busy': { facts: { ...FULL, camera: 'unavailable' } },
  'off-ios': { facts: { ...FULL, camera: 'disabled', nfc: { ...FULL.nfc, device: 'sheet' } } },
  'operator-none': {
    facts: {
      ...FULL,
      hasCamera: false,
      camera: 'off',
      nfc: { ...FULL.nfc, device: null },
      reader: { paired: false },
    },
    desk: true,
  },
  // A Console-started tag write: the device is on its write screen, the camera is off and NFC is engaged.
  'tag-write-android': { facts: { ...FULL, camera: 'disabled', writing: true }, nfcOn: true },
  'tag-write-ios': {
    facts: { ...FULL, camera: 'disabled', writing: true, nfc: { ...FULL.nfc, device: 'sheet' } },
    reading: true,
  },
  'tag-write-desk': {
    facts: { ...FULL, hasCamera: false, camera: 'off', writing: true, reader: { paired: false } },
    desk: true,
    reading: true,
  },
  'off-none': {
    facts: { ...FULL, hasCamera: false, camera: 'off', nfc: { ...FULL.nfc, enabled: false } },
  },
};

export const barCase = (c: string | null) => (c && c in CASES ? c : 'all');

export function BarVisual({ scenario }: { scenario: string }) {
  const c = CASES[scenario] ?? CASES.all;
  const [facts] = useState(c?.facts ?? FULL);
  const controls = barControlsOf(facts);
  const status: CameraStatus = facts.camera;
  const noop = () => undefined;
  return (
    <ScanPreviewScreen
      outcome={null}
      strip={null}
      recent={recentRows(false)}
      menu={<MenuTrigger />}
      look={lookFromUrl()}
      controls={
        <BarControls
          controls={controls}
          nfcOn={c?.nfcOn ?? true}
          reading={c?.reading ?? false}
          onCamera={noop}
          onNfc={noop}
          onType={noop}
          onReader={noop}
        />
      }
      camera={
        <CameraLayer
          videoRef={{ current: null }}
          status={status}
          checking={false}
          result={false}
          stage={{
            controls,
            nfcOn: c?.nfcOn ?? true,
            recent: { title: 'Anna Park', meta: 'Checked in · 7:44 PM' },
            onAction: noop,
            ...(c?.desk ? { desk: true } : {}),
          }}
        />
      }
    />
  );
}

/** The case a gallery URL names, or the default. */
export const pick = <T extends string>(l: readonly T[], v: string | null, d: T) =>
  l.find((c) => c === v) ?? d;
