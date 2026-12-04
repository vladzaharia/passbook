import { ScanShell } from '../ui/scan-shell.tsx';
import { Stage } from '../ui/stage.tsx';

const plain = (title: string, line: string) => (
  <ScanShell cardMode="boot" card={<Stage kind="plain" title={title} line={line} />} />
);

export const unknownSlate = plain('Update this app', 'This screen needs a newer version.');
/** A switch to a public screen waits here until the queued reads have an answer. */
export const holdSlate = plain('Updating this screen', 'Reconnect to finish.');
/** A kiosk visitor mid-entry when the device is switched. */
export const deskSlate = plain('Please see the desk', 'This screen is being updated.');
