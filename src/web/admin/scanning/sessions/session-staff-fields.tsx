import { UserCheck } from 'lucide-react';
import { FormField, SectionHead, Select, SwitchRow } from '@/web/ui/index.ts';
import type { SessionDraft as ScannerDraft } from './draft.ts';

export function SessionStaff({
  draft,
  set,
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
}) {
  return (
    <section className="mt-6 grid gap-4 border-t border-border pt-6">
      <SectionHead icon={UserCheck} title="Staff access" />
      <SwitchRow
        label="Require staff sign-in"
        checked={draft.staffSignIn}
        onCheckedChange={(staffSignIn) => set({ staffSignIn })}
      />
      <FormField label="Staff access without sign-in">
        {(p) => (
          <Select
            {...p}
            value={draft.roleWithoutSignIn}
            onValueChange={(v) =>
              set({ roleWithoutSignIn: v as ScannerDraft['roleWithoutSignIn'] })
            }
            options={[
              { value: 'door', label: 'Check-in staff' },
              { value: 'desk', label: 'Desk staff' },
            ]}
          />
        )}
      </FormField>
      <FormField label="Who can admit again">
        {(p) => (
          <Select
            {...p}
            value={draft.letInAgain}
            onValueChange={(v) => set({ letInAgain: v as ScannerDraft['letInAgain'] })}
            options={[
              { value: 'anyone', label: 'Anyone' },
              { value: 'manager', label: 'Managers' },
              { value: 'never', label: 'No one' },
            ]}
          />
        )}
      </FormField>
      <SwitchRow
        label="Hard limit"
        checked={draft.hardLimit}
        onCheckedChange={(hardLimit) => set({ hardLimit })}
      />
    </section>
  );
}
