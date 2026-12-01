import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { Button, Dialog, DialogContent, FormField, Select } from '@/web/ui/index.ts';
import { AddDeviceDialog } from './sessions/add-device-dialog.tsx';
import { useScanningSessions } from './sessions/api.ts';
import type { ScanStaff } from './staff-dialogs.tsx';

/** Staff → Pair a phone: pick a session, then a Personal Handheld for this person. */
export function StaffPairPhone({ staff, onClose }: { staff: ScanStaff; onClose: () => void }) {
  const { orgId } = useOrgScope();
  const sessions = useScanningSessions(orgId ?? undefined);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = sessions;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const active = (sessions.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (s) => s.status === 'active',
  );
  const [picked, setPicked] = useState<string>();
  const [chosen, setChosen] = useState(false);
  const session = active.find((s) => s.id === (picked ?? active[0]?.id));
  if (chosen && session)
    return (
      <AddDeviceDialog
        session={session}
        onClose={onClose}
        initial={{
          kind: 'staff',
          layout: 'phone',
          ownership: 'personal',
          personalStaffId: staff.id,
          name: `${staff.name} phone`.slice(0, 40),
        }}
      />
    );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Pair a phone"
        footer={
          <Button disabled={!session} onClick={() => setChosen(true)}>
            Next
          </Button>
        }
      >
        {active.length ? (
          <FormField label="Session">
            {(p) => (
              <Select
                {...p}
                value={session?.id ?? ''}
                onValueChange={setPicked}
                options={active.map((s) => ({ value: s.id, label: s.name }))}
              />
            )}
          </FormField>
        ) : (
          <p className="text-sm text-fg-muted">
            {sessions.isPending ? 'Loading' : 'No active session'}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The row action, absent for a disabled person. */
export const pairPhoneAction = (person: ScanStaff, onSelect: () => void) =>
  person.disabledAt === null ? [{ label: 'Pair a phone', icon: Smartphone, onSelect }] : [];
