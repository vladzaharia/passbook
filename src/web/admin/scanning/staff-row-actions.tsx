import {
  Ban,
  CircleCheck,
  IdCard,
  Link2,
  Link2Off,
  LockOpen,
  Pencil,
  RotateCw,
} from 'lucide-react';
import { RowActions } from '@/web/ui/index.ts';
import { BADGE_ADMIN_COPY } from './badges/badge-copy.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { pairPhoneAction } from './staff-pair-phone.tsx';
import type { PinToolDialog } from './staff-pin-cells.tsx';

export type StaffDialog =
  | { type: 'create' }
  | { type: 'edit'; staff: ScanStaff }
  | { type: 'status'; staff: ScanStaff }
  | { type: 'reset'; staff: ScanStaff }
  | { type: 'pair'; staff: ScanStaff }
  | { type: 'link'; staff: ScanStaff }
  | { type: 'unlink'; staff: ScanStaff }
  | { type: 'pin'; name: string; pin: string }
  | PinToolDialog;

/** A row's action menu: edit, link, pair a phone, open the badge, reset or unlock the PIN, disable. */
export function StaffRowActions({
  person,
  setDialog,
  onBadge,
}: {
  person: ScanStaff;
  setDialog: (dialog: StaffDialog) => void;
  /** Opens the person's badge panel; absent without `scanning:read`. */
  onBadge: ((person: ScanStaff) => void) | undefined;
}) {
  const disabled = person.disabledAt !== null;
  return (
    <RowActions
      label={`Actions for ${person.name}`}
      actions={[
        {
          label: 'Edit',
          icon: Pencil,
          onSelect: () => setDialog({ type: 'edit', staff: person }),
        },
        ...(disabled
          ? []
          : [
              person.link
                ? {
                    label: 'Unlink person',
                    icon: Link2Off,
                    onSelect: () => setDialog({ type: 'unlink', staff: person }),
                  }
                : {
                    label: 'Link person',
                    icon: Link2,
                    onSelect: () => setDialog({ type: 'link', staff: person }),
                  },
            ]),
        ...pairPhoneAction(person, () => setDialog({ type: 'pair', staff: person })),
        ...(onBadge
          ? [{ label: BADGE_ADMIN_COPY.column, icon: IdCard, onSelect: () => onBadge(person) }]
          : []),
        {
          label: 'Reset PIN',
          icon: RotateCw,
          onSelect: () => setDialog({ type: 'reset', staff: person }),
        },
        ...(person.pinLockedToday
          ? [
              {
                label: 'Unlock PIN',
                icon: LockOpen,
                onSelect: () => setDialog({ type: 'unlock', staff: person }),
              },
            ]
          : []),
        {
          label: disabled ? 'Enable' : 'Disable',
          icon: disabled ? CircleCheck : Ban,
          destructive: !disabled,
          onSelect: () => setDialog({ type: 'status', staff: person }),
        },
      ]}
    />
  );
}
