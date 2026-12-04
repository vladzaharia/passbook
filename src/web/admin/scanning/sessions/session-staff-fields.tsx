import { UserCheck } from 'lucide-react';
import { SectionHead, SegmentedControl, SwitchRow } from '@/web/ui/index.ts';
import { InfoSwitchRow } from '../info-tip.tsx';
import type { SessionDraft as ScannerDraft } from './draft.ts';

const ROLE = [
  { value: 'door', label: 'Check-in staff' },
  { value: 'desk', label: 'Desk staff' },
] as const;
const AGAIN = [
  { value: 'anyone', label: 'Anyone' },
  { value: 'manager', label: 'Managers' },
  { value: 'never', label: 'No one' },
] as const;

export function SessionStaff({
  draft,
  set,
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
}) {
  return (
    <SectionHead icon={UserCheck} title="Staff access" id="session-staff">
      <SwitchRow
        label="Require staff sign-in"
        checked={draft.staffSignIn}
        onCheckedChange={(staffSignIn) => set({ staffSignIn })}
      />
      <SegmentedControl
        label="Staff access without sign-in"
        options={ROLE}
        value={draft.roleWithoutSignIn}
        onValueChange={(roleWithoutSignIn) => set({ roleWithoutSignIn })}
      />
      <SegmentedControl
        label="Who can admit again"
        options={AGAIN}
        value={draft.letInAgain}
        onValueChange={(letInAgain) => set({ letInAgain })}
      />
      <InfoSwitchRow
        label="Hard limit"
        info="Full is final at this door, for everyone. Set it on a zone or an event to cover every door."
        checked={draft.hardLimit}
        onCheckedChange={(hardLimit) => set({ hardLimit })}
      />
    </SectionHead>
  );
}
