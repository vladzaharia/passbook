import { DoorOpen, ShieldCheck, Store } from 'lucide-react';
import { useId, useState } from 'react';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import {
  CreateScanStaffSchema,
  ScanStaffSchema,
  StaffPinSchema,
  UpdateScanStaffSchema,
} from '@/shared/contracts/scanners.ts';
import { COPY as STAFF_LESSON } from '@/shared/tours/lessons/staff-and-pins/copy.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError, UserMessageError } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import {
  ConfirmDialog,
  FormDialog,
  FormField,
  Input,
  OptionTile,
  SegmentedControl,
  SwitchRow,
  useFormErrors,
} from '@/web/ui/index.ts';
import { useDockState } from '@/web/ui/lesson/dock-store.ts';
import { IDENTIFY_LABEL } from './identify-copy.ts';
import { issued } from './scanner-api.ts';
import { type ScanStaff, staffPath } from './staff-dialogs.tsx';

const CreatedStaffSchema = StaffPinSchema.extend({ staff: ScanStaffSchema });

type CameraChoice = 'device' | 'on' | 'off';
const cameraOptions = (role: ScanRole) => [
  { value: 'device', label: role === 'manager' ? 'Default (off)' : 'Device default' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];
const cameraBody = (c: CameraChoice) => (c === 'device' ? null : c);

const ROLES = [
  { value: 'door', label: 'Door', description: 'Look up passes and check in.', icon: DoorOpen },
  { value: 'desk', label: 'Desk', description: 'Also add, take and use up.', icon: Store },
  {
    value: 'manager',
    label: 'Manager',
    description: 'Set values and override check-ins and undos.',
    icon: ShieldCheck,
  },
] as const;

/**
 * Add or edit one person. These writes deliberately bypass the mutation cache: create and reset
 * return one-time PINs. A write that may or may not have landed ends in a result that says to check
 * the list, never in a second try.
 */
export function StaffFormDialog({
  orgId,
  staff,
  onClose,
  onSaved,
  onCreated,
  onUncertain,
}: {
  orgId: string;
  staff?: ScanStaff;
  onClose: () => void;
  onSaved: () => void;
  onCreated: (name: string, pin: string) => void;
  onUncertain: () => void;
}) {
  const roleGroup = useId();
  // While the Staff and PINs lesson runs, the new person is a practice row: Test only, never a Live sign-in.
  const practice = useDockState().active === STAFF_LESSON.id;
  const mode = useMode();
  const [name, setName] = useState(staff?.name ?? '');
  const [role, setRole] = useState<ScanRole>(staff?.role ?? 'door');
  const [camera, setCamera] = useState<CameraChoice>(staff?.cameraDefault ?? 'device');
  const [identify, setIdentify] = useState(staff?.identify ?? false);
  const [uncertain, setUncertain] = useState('');
  const [confirmRole, setConfirmRole] = useState(false);
  const parsed = CreateScanStaffSchema.safeParse({ orgId, name, role });
  const check = useFormErrors({
    name: parsed.success ? undefined : 'Enter a name of up to 40 plain-text characters.',
  });
  const dirty =
    name !== (staff?.name ?? '') ||
    role !== (staff?.role ?? 'door') ||
    camera !== (staff?.cameraDefault ?? 'device') ||
    identify !== (staff?.identify ?? false);

  async function save() {
    if (!parsed.success) return;
    try {
      if (staff) {
        const body = UpdateScanStaffSchema.parse({
          name: parsed.data.name,
          role: parsed.data.role,
          ...(camera !== (staff.cameraDefault ?? 'device')
            ? { cameraDefault: cameraBody(camera) }
            : {}),
          ...(identify !== (staff.identify ?? false) ? { identify } : {}),
        });
        await api.patch(staffPath(staff.id), ScanStaffSchema, body, { query: { orgId } });
        onSaved();
      } else {
        if (practice && mode !== 'test') throw new UserMessageError(STAFF_LESSON.add.needsTest);
        const created = await api.post('/api/v1/scan-staff', CreatedStaffSchema, {
          ...parsed.data,
          ...(practice ? { practice: true } : {}),
          ...(camera === 'device' ? {} : { cameraDefault: camera }),
          ...(identify ? { identify } : {}),
        });
        onCreated(created.staff.name, issued(created.pin));
      }
    } catch (cause) {
      if (!isApiError(cause) || (cause.status !== 0 && cause.status < 500)) throw cause;
      setUncertain(
        staff
          ? 'Could not confirm whether changes were saved. Check the staff list before trying again.'
          : 'Could not confirm whether staff was added. Check the staff list before trying again; if the PIN is missing, reset it.',
      );
      onUncertain();
    }
  }

  function submit() {
    if (!staff) return save();
    if (!dirty) return onClose();
    if (role !== staff.role) return setConfirmRole(true);
    return save();
  }

  return (
    <>
      <FormDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={staff ? `Edit ${staff.name}` : 'Add staff'}
        description={
          practice && !staff
            ? STAFF_LESSON.add.dialogNote
            : 'Staff and their PINs are shared across live and test.'
        }
        dirty={dirty && !uncertain}
        check={check}
        onSubmit={submit}
        submitLabel={staff ? 'Save changes' : 'Add staff'}
        result={
          uncertain
            ? {
                title: 'Not confirmed',
                body: <p className="text-sm text-fg">{uncertain}</p>,
                onDone: onClose,
              }
            : undefined
        }
      >
        <FormField label="Name" required error={check.errors.name}>
          {(props) => (
            <Input
              {...props}
              data-autofocus
              data-tour="st-name"
              value={name}
              maxLength={40}
              placeholder="Sam K."
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </FormField>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium text-fg-strong">Role</legend>
          {ROLES.map((option) => (
            <OptionTile
              key={option.value}
              name={roleGroup}
              value={option.value}
              label={option.label}
              description={option.description}
              icon={option.icon}
              checked={role === option.value}
              onSelect={() => setRole(option.value)}
              data-tour={
                option.value === 'desk'
                  ? 'st-role-desk'
                  : option.value === 'manager'
                    ? 'st-role-manager'
                    : undefined
              }
            />
          ))}
        </fieldset>
        <FormField label="Camera starts">
          {() => (
            <SegmentedControl
              label="Camera starts"
              value={camera}
              onValueChange={(v) => setCamera(v as CameraChoice)}
              options={cameraOptions(role)}
              block
            />
          )}
        </FormField>
        {role === 'manager' ? null : (
          <SwitchRow label={IDENTIFY_LABEL} checked={identify} onCheckedChange={setIdentify} />
        )}
      </FormDialog>
      {staff ? (
        <ConfirmDialog
          open={confirmRole}
          onOpenChange={setConfirmRole}
          title={`Change ${staff.name}'s role?`}
          description="Their scanner permissions change in both live and test."
          confirmLabel="Change role"
          data-tour="st-confirm"
          onConfirm={save}
        />
      ) : null}
    </>
  );
}
