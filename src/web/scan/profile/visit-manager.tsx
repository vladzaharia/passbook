import { ScanLine } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import { BadgeNote } from '../boot/badge-parts.tsx';
import { ProfileDesk } from '../operator/record/profile-desk.tsx';
import { OverrideTrays } from '../result/override-trays.tsx';
import { useBadgeOverride } from '../result/use-badge-override.ts';
import { SheetButton } from '../staff-sheet/sheet-frame.tsx';
import type { VisitApproval } from './visit-approval.ts';

export function VisitManager({
  visit,
  api,
  children,
}: {
  visit: VisitApproval;
  api: ScanApi;
  children: ReactNode;
}) {
  const [approved, setApproved] = useState(false);
  const badge = useBadgeOverride({
    api,
    claims: visit.claims,
    holdKey: visit.key,
    start: visit.start,
    onDone: visit.restore,
    onProfileGrant(value) {
      if (visit.approved(value)) setApproved(true);
    },
  });
  useLayoutEffect(() => {
    if (badge.view === 'idle' || badge.view === 'refused') visit.restore();
  }, [visit, badge.view]);
  useLayoutEffect(() => {
    if (!approved) return;
    const id = setTimeout(() => visit.complete({ step: 'cancel' }), visit.remaining());
    return () => clearTimeout(id);
  }, [approved, visit]);
  if (approved) {
    const details = visit.details();
    return details ? <ProfileDesk {...details} api={api} onFinish={visit.complete} /> : null;
  }
  return (
    <>
      {badge.view === 'refused' ? <BadgeNote line={badge.line} /> : null}
      <SheetButton onClick={badge.open} aria-haspopup="dialog" testId="scan-override-badge">
        <ScanLine aria-hidden size={20} /> Manager badge
      </SheetButton>
      {children}
      <OverrideTrays o={badge} />
    </>
  );
}
