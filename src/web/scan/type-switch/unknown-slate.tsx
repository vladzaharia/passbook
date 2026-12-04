import { ScanShell } from '../ui/scan-shell.tsx';
import { Stage } from '../ui/stage.tsx';

export const unknownSlate = (
  <ScanShell
    cardMode="boot"
    card={<Stage kind="plain" title="Update this app" line="This screen needs a newer version." />}
  />
);
