/** The stop screens of the visual gallery (`?visual=1&surface=stage&kind=paused|ended|offline|unpaired`). */

import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { buttonVariants } from '../ui/button-variants.ts';
import { PairView } from './boot/pair-view.tsx';
import { fill, UI_COPY } from './ui/copy.ts';
import { ScanShell } from './ui/scan-shell.tsx';
import { Stage } from './ui/stage.tsx';

export const STAGE_KINDS = ['paused', 'ended', 'offline', 'unpaired'] as const;
export type StageCase = (typeof STAGE_KINDS)[number];

export function StageVisual({ kind }: { kind: StageCase }) {
  const card =
    kind === 'unpaired' ? (
      <PairView onPair={() => undefined} />
    ) : kind === 'offline' ? (
      <Stage
        kind="offline"
        title={UI_COPY.offline}
        line={UI_COPY.waiting}
        onRetry={() => undefined}
      />
    ) : kind === 'paused' ? (
      <Stage
        kind="paused"
        title={UI_COPY.paused}
        line={fill(UI_COPY.pausedBy, { role: UI_COPY.roleManager })}
      />
    ) : (
      <Stage
        kind="ended"
        title={SCAN_COPY.sessionEnded.title}
        line={SCAN_COPY.sessionEnded.line}
        action={
          <button className={buttonVariants()} type="button">
            {UI_COPY.chooseEvent}
          </button>
        }
      />
    );
  return <ScanShell branding={{ accent: '#0f766e', logo: null }} cardMode="boot" card={card} />;
}
