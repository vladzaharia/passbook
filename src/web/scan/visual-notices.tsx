import { useState } from 'react';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { fixtureOutcome } from './machine/fixtures.test-support.ts';
import { ScanPreviewScreen } from './preview-screen.tsx';
import { MenuTrigger } from './ui/capsule.tsx';
import { CountChip } from './ui/chips.tsx';
import { NoticeChip, type ScanNotice } from './ui/notice-chip.tsx';
import { NoticeSheet } from './ui/notice-sheet.tsx';

export const NOTICE_CASES = ['outage', 'degraded', 'notice', 'none'] as const;
const POSTED = Date.UTC(2026, 11, 4, 22, 47);
export const VISUAL_NOTICES: ScanNotice[] = [
  {
    id: 'n1',
    title: 'Scans failing',
    body: 'Entries are saved on this device and sync when the service is back.',
    status: 'investigating',
    impact: 'outage',
    updatedAt: POSTED,
  },
  {
    id: 'n2',
    title: 'Slow lookups',
    body: 'Searching people takes longer than usual.',
    status: 'identified',
    impact: 'degraded',
    updatedAt: POSTED - 3_600_000,
  },
];

/** The capsule's notice chip and its sheet, for the visual sweep. `open=1` opens the sheet. */
export function NoticeVisual({
  scenario,
  open,
}: {
  scenario: (typeof NOTICE_CASES)[number];
  open: boolean;
}) {
  const [shown, setShown] = useState(open);
  const notices =
    scenario === 'none'
      ? []
      : scenario === 'outage'
        ? VISUAL_NOTICES
        : [{ ...VISUAL_NOTICES[1], impact: scenario } as ScanNotice];
  return (
    <ScanPreviewScreen
      outcome={fixtureOutcome('ready', 'choose')}
      chips={
        <>
          <CountChip count={312} capacity={500} />
          <NoticeChip notices={notices} hidden={false} onOpen={() => setShown(true)} />
        </>
      }
      menu={<MenuTrigger />}
    >
      {shown ? (
        <NoticeSheet
          notices={notices}
          timeZone={DEFAULT_TIME_ZONE}
          now={POSTED + 60_000}
          onClose={() => setShown(false)}
        />
      ) : null}
    </ScanPreviewScreen>
  );
}
