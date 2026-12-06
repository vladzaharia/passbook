import { useState } from 'react';
import { LinkScanStaffSchema, ScanStaffSchema } from '@/shared/contracts/scanners.ts';
import { api } from '@/web/lib/api.ts';
import { ConfirmDialog, FormDialog, FormField, Input, useFormErrors } from '@/web/ui/index.ts';
import { type ScanStaff, staffPath } from './staff-dialogs.tsx';

export function StaffLinkDialog({
  orgId,
  staff,
  onClose,
  onSaved,
}: {
  orgId: string;
  staff: ScanStaff;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState('');
  const parsed = LinkScanStaffSchema.safeParse({ email });
  const check = useFormErrors({
    email: parsed.success ? undefined : 'Enter the email of a PassBook user.',
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Link ${staff.name}`}
      dirty={email !== ''}
      check={check}
      submitLabel="Link"
      onSubmit={async () => {
        if (!parsed.success) return;
        await api.put(`${staffPath(staff.id)}/link`, ScanStaffSchema, parsed.data, {
          query: { orgId },
        });
        onSaved();
      }}
    >
      <FormField label="Email" required error={check.errors.email}>
        {(props) => (
          <Input
            {...props}
            data-autofocus
            type="email"
            value={email}
            maxLength={254}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </FormField>
    </FormDialog>
  );
}

export function StaffUnlinkDialog({
  orgId,
  staff,
  onClose,
  onSaved,
}: {
  orgId: string;
  staff: ScanStaff;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Unlink ${staff.name}?`}
      description={`${staff.link?.name ?? 'This person'} loses staff access through this link.`}
      confirmLabel="Unlink"
      destructive
      onConfirm={async () => {
        try {
          await api.deleteJson(`${staffPath(staff.id)}/link`, ScanStaffSchema, {
            query: { orgId },
          });
        } finally {
          onSaved();
        }
      }}
    />
  );
}
