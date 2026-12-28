import {
  Ban,
  CircleCheck,
  IdCard,
  Link2,
  Link2Off,
  LockOpen,
  Pencil,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Undo2,
  UserRoundCheck,
} from 'lucide-react';
import type { TrainingStaffRow } from '@/shared/contracts/scan-training-progress.ts';
import { STAFF_TRAINING_COPY as C } from '@/shared/copy/scan-practice-staff.ts';
import { RowActions } from '@/web/ui/index.ts';
import { BADGE_ADMIN_COPY } from './badges/badge-copy.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { pairPhoneAction } from './staff-pair-phone.tsx';
import type { PinToolDialog } from './staff-pin-cells.tsx';
import { canReset, canSignOff, canUndo, type TrainingDialog } from './staff-training-dialogs.tsx';

export type StaffDialog =
  | { type: 'create' }
  | { type: 'edit'; staff: ScanStaff }
  | { type: 'desk-permissions'; staff: ScanStaff }
  | { type: 'status'; staff: ScanStaff }
  | { type: 'reset'; staff: ScanStaff }
  | { type: 'pair'; staff: ScanStaff }
  | { type: 'link'; staff: ScanStaff }
  | { type: 'unlink'; staff: ScanStaff }
  | { type: 'pin'; name: string; pin: string }
  | TrainingDialog
  | PinToolDialog;

/** A row's action menu: edit, link, pair a phone, open the badge, reset or unlock the PIN, disable. */
export function StaffRowActions({
  person,
  canDeskManage = false,
  setDialog,
  onBadge,
  training,
}: {
  person: ScanStaff;
  canDeskManage?: boolean;
  setDialog: (dialog: StaffDialog) => void;
  /** Opens the person's badge panel; absent without `scanning:read`. */
  onBadge: ((person: ScanStaff) => void) | undefined;
  training?: TrainingStaffRow | undefined;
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
        ...(canDeskManage && !disabled
          ? [
              {
                label: 'Desk permissions',
                icon: ShieldCheck,
                onSelect: () => setDialog({ type: 'desk-permissions', staff: person }),
              },
            ]
          : []),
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
        ...(training
          ? [
              ...(canSignOff(training) && !disabled
                ? [
                    {
                      label: C.actionSignOff,
                      icon: UserRoundCheck,
                      onSelect: () =>
                        setDialog({
                          type: 'train-signoff',
                          id: person.id,
                          name: person.name,
                          row: training,
                        }),
                    },
                  ]
                : []),
              ...(canUndo(training)
                ? [
                    {
                      label: C.actionUndo,
                      icon: Undo2,
                      onSelect: () =>
                        setDialog({
                          type: 'train-undo',
                          id: person.id,
                          name: person.name,
                          row: training,
                        }),
                    },
                  ]
                : []),
              ...(canReset(training)
                ? [
                    {
                      label: C.actionReset,
                      icon: RotateCcw,
                      onSelect: () =>
                        setDialog({
                          type: 'train-reset',
                          id: person.id,
                          name: person.name,
                          row: training,
                        }),
                    },
                  ]
                : []),
            ]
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
