/** Look up in the visual gallery (`?visual=1&surface=look&case=`): the card states over a camera backdrop. */
import { useState } from 'react';
import type { IdentifyResult } from './machine/identify-state.ts';
import { LookActions } from './result/look-actions.tsx';
import { IdentityCard } from './result/look-card.tsx';
import { FailedCard, NotFoundCard, OfflineCard } from './result/look-states.tsx';
import { QuickNote } from './result/quick-note.tsx';
import { IdentifyStage, ModeFlash } from './ui/look-stage.tsx';
import { ModeToggle } from './ui/mode-toggle.tsx';

export const LOOK_CASES = [
  'toggle',
  'found',
  'several',
  'notes',
  'not-found',
  'offline',
  'failed',
  'note',
  'flash',
  'flash-off',
] as const;
export type LookCase = (typeof LOOK_CASES)[number];

const AT = Date.UTC(2026, 11, 7, 18);
const pass = (id: string, title: string, inNow: { since: number } | null = null) => ({
  passId: id,
  title,
  status: 'active' as const,
  validity: { from: null, until: null },
  inNow,
  actions: [{ id: 'check_in' as const, label: 'Check in', allowed: true }],
});
const record = (passes: ReturnType<typeof pass>[], notes: boolean): IdentifyResult => ({
  id: 'id1',
  at: AT,
  outcome: 'identified',
  record: {
    holder: { title: 'Mara Quinn', subtitle: 'Member since 2024', photoUrl: null, display: null },
    passes,
    recent: [
      {
        scanId: 's1',
        at: AT - 86_400_000,
        actionLabel: 'Checked in',
        outcome: 'ok',
        scannerName: 'Front door',
      },
      {
        scanId: 's2',
        at: AT - 3 * 86_400_000,
        actionLabel: 'Checked in',
        outcome: 'ok',
        scannerName: 'Side door',
      },
    ],
    ...(notes
      ? {
          notes: {
            items: [
              {
                id: 'n1',
                at: AT - 7_200_000,
                body: 'Waiver signed, photo ID seen',
                by: 'Theo',
                own: false,
                edited: false,
              },
              {
                id: 'n2',
                at: AT - 86_400_000,
                body: 'Prefers the side door',
                by: 'You',
                own: true,
                edited: false,
              },
            ],
            total: 5,
          },
        }
      : {}),
  },
});
const MISS: IdentifyResult = { id: 'id2', at: AT, outcome: 'not_found' };
const noop = () => undefined;

export function LookVisual({ scenario }: { scenario: LookCase }) {
  const [mode, setMode] = useState<'check-in' | 'look-up'>('look-up');
  const toggle = (
    <div className="scan-visual-bar">
      <ModeToggle mode={mode} onMode={setMode} canIdentify />
    </div>
  );
  const frame = (card: React.ReactNode, actions: React.ReactNode) => (
    <div className="scan-visual-look">
      <div className="scan-visual-camera" />
      <IdentifyStage />
      <div className="scan-visual-look-card">
        {card}
        <div className="scan-sheet-actions scan-visual-look-actions">{actions}</div>
      </div>
      {toggle}
    </div>
  );
  switch (scenario) {
    case 'toggle':
      return (
        <div className="scan-visual-look">
          <div className="scan-visual-camera" />
          <IdentifyStage />
          {toggle}
        </div>
      );
    case 'flash':
    case 'flash-off':
      return (
        <div className="scan-visual-look">
          <div className="scan-visual-camera" />
          <ModeFlash
            mode={scenario === 'flash' ? 'identify' : 'check_in'}
            dropped={scenario === 'flash-off'}
          />
          {toggle}
        </div>
      );
    case 'several':
      return frame(
        <IdentityCard
          result={record(
            [pass('a', 'Season pass', { since: AT - 1_800_000 }), pass('b', 'Guest pass')],
            false,
          )}
          local={[]}
          onCheckIn={noop}
        />,
        <LookActions rowCheckIn onNote={noop} onDone={noop} />,
      );
    case 'notes':
      return frame(
        <IdentityCard
          result={record([pass('a', 'Season pass')], true)}
          local={[{ id: 'l1', body: 'Lost her key tag', offline: true }]}
          onCheckIn={noop}
        />,
        <LookActions checkIn={noop} onNote={noop} onDone={noop} />,
      );
    case 'not-found':
      return frame(
        <NotFoundCard result={MISS} input={{ method: 'camera', code: 'K7QM-92XD' } as never} />,
        <LookActions onSearch={noop} onDone={noop} />,
      );
    case 'offline':
      return frame(
        <OfflineCard
          look={{ listed: true, status: 'valid', state: 'in', listAt: AT - 600_000 } as never}
          at={AT}
        />,
        <LookActions onNote={noop} onDone={noop} />,
      );
    case 'failed':
      return frame(<FailedCard at={AT} />, <LookActions onRetry={noop} onDone={noop} />);
    case 'note':
      return (
        <div className="scan-visual-look">
          <div className="scan-visual-camera" />
          <QuickNote
            who="Mara Quinn"
            suggestions={['Waiver signed', 'Photo ID seen', 'Needs a new tag']}
            onSave={async () => true}
            onClose={noop}
          />
        </div>
      );
    default:
      return frame(
        <IdentityCard
          result={record([pass('a', 'Season pass')], false)}
          local={[]}
          onCheckIn={noop}
        />,
        <LookActions checkIn={noop} onNote={noop} onDone={noop} />,
      );
  }
}
