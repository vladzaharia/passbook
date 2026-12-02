import { useState } from 'react';
import type { ScanHost } from '@/shared/contracts/scan-hosts.ts';
import { EMAIL_INVALID_MESSAGE, strictEmail } from '@/shared/email.ts';
import { FormDialog, FormField, Input, SwitchRow, toast, useFormErrors } from '@/web/ui/index.ts';
import { HOST_NAME_MAX, useAddHost, useEditHost } from './hosts-api.ts';

/** Add a host, or edit one: name, address and whether they hear when their guest arrives. */
export function HostDialog({
  orgId,
  host,
  onClose,
}: {
  orgId: string;
  host?: ScanHost;
  onClose: () => void;
}) {
  const add = useAddHost(orgId);
  const edit = useEditHost(orgId);
  const [name, setName] = useState(host?.displayName ?? '');
  const [email, setEmail] = useState(host?.email ?? '');
  const [notify, setNotify] = useState(host?.notify ?? true);
  const trimmed = name.trim();
  const address = strictEmail(email);
  const check = useFormErrors({
    name: !trimmed
      ? 'Enter a name.'
      : trimmed.length > HOST_NAME_MAX
        ? `Use ${HOST_NAME_MAX} characters or fewer.`
        : undefined,
    email: address ? undefined : email.trim() ? EMAIL_INVALID_MESSAGE : 'Enter an email.',
  });
  const dirty =
    trimmed !== (host?.displayName ?? '') ||
    (address ?? email.trim()) !== (host?.email ?? '') ||
    notify !== (host?.notify ?? true);

  async function save() {
    if (!address || !trimmed) return;
    const body = { displayName: trimmed, email: address, notify };
    if (host) await edit.mutateAsync({ host, body });
    else await add.mutateAsync(body);
    toast.success(host ? 'Saved' : `${trimmed} added`);
    onClose();
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={host ? `Edit ${host.displayName}` : 'Add host'}
      dirty={dirty}
      check={check}
      onSubmit={host && !dirty ? onClose : save}
      submitLabel={host ? 'Save changes' : 'Add host'}
      busy={add.isPending || edit.isPending}
    >
      {({ errors, clear }) => (
        <>
          <FormField label="Name" required error={check.errors.name ?? errors.displayName}>
            {(props) => (
              <Input
                {...props}
                data-autofocus
                value={name}
                maxLength={HOST_NAME_MAX}
                placeholder="e.g. Sam K."
                onChange={(event) => {
                  setName(event.target.value);
                  clear('displayName');
                }}
              />
            )}
          </FormField>
          <FormField label="Email" required error={check.errors.email ?? errors.email}>
            {(props) => (
              <Input
                {...props}
                type="email"
                autoComplete="off"
                value={email}
                placeholder="e.g. sam@example.com"
                onChange={(event) => {
                  setEmail(event.target.value);
                  clear('email');
                }}
              />
            )}
          </FormField>
          <SwitchRow
            label="Email when their guest arrives"
            checked={notify}
            onCheckedChange={setNotify}
          />
        </>
      )}
    </FormDialog>
  );
}
