import { RotateCw, Volume2, VolumeX } from 'lucide-react';
import { parseNativeUserAgent } from '../../../shared/contracts/native-shell.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { StaffSheet, type StaffSheetItem } from '../staff-sheet/staff-sheet.tsx';
import './staff-entry.css';

const S = KIOSK_COPY.staff;

/** The device line: name, connection, version. */
export function deviceLine(name: string | undefined, online: boolean, userAgent: string): string {
  const native = parseNativeUserAgent(userAgent);
  return [name, online ? S.online : S.offline, native ? native.version : S.web]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The Marquee staff sheet: Lobby's shared sheet with Pause, Sound and Reload. Each row only asks for
 * its act; the badge, the grant and the effect are the caller's. The sheet closes itself after 20 s
 * without a touch.
 */
export function StaffMenu({
  device,
  paused,
  soundAvailable,
  soundOn,
  error = null,
  onPauseToggle,
  onSoundToggle,
  onReload,
  onDone,
}: {
  device: string;
  paused: boolean;
  /** Sound is offered only when the scanner has it on. */
  soundAvailable: boolean;
  soundOn: boolean;
  /** The line a refused act leaves. */
  error?: string | null;
  onPauseToggle: () => void;
  onSoundToggle: () => void;
  onReload: () => void;
  onDone: () => void;
}) {
  const items: StaffSheetItem[] = [];
  if (soundAvailable)
    items.push({
      id: 'sound',
      testId: 'mq-staff-sound',
      icon: soundOn ? <Volume2 /> : <VolumeX />,
      label: S.sound,
      value: soundOn ? S.on : S.off,
      onClick: onSoundToggle,
    });
  items.push({
    id: 'reload',
    testId: 'mq-staff-reload',
    icon: <RotateCw />,
    label: S.reload,
    onClick: onReload,
  });
  return (
    <StaffSheet
      testId="mq-staff-menu"
      title={S.staff}
      backLabel={KIOSK_COPY.walkIn.back}
      doneLabel={S.done}
      paused={paused}
      pauseTestId="mq-staff-pause"
      items={items}
      device={device}
      error={error}
      busy={false}
      onPauseToggle={onPauseToggle}
      onDone={onDone}
    />
  );
}
