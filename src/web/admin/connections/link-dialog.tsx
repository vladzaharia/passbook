import { useState } from 'react';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import { FormDialog, FormField, Input, toast, useFormErrors } from '../../ui/index.ts';
import { useBindLink } from './sync-api.ts';

/** Binds an upstream record to one of the organization's passes. */
export function LinkDialog({
  connectionId,
  open,
  onOpenChange,
}: {
  connectionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const bind = useBindLink(connectionId);
  const [objectType, setObjectType] = useState('');
  const [externalId, setExternalId] = useState('');
  const [localId, setLocalId] = useState<string>();
  const check = useFormErrors({
    ...(localId ? {} : { localId: 'Choose a pass.' }),
    ...(objectType.trim() ? {} : { objectType: 'Enter the object type.' }),
    ...(externalId.trim() ? {} : { externalId: 'Enter the record id.' }),
  });
  async function submit() {
    if (!localId) return;
    await bind.mutateAsync({
      objectType: objectType.trim(),
      externalId: externalId.trim(),
      localId,
    });
    toast.success('Record linked');
    onOpenChange(false);
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Link a record"
      size="sm"
      dirty={Boolean(localId || objectType || externalId)}
      check={check}
      onSubmit={submit}
      submitLabel="Link record"
      onClose={() => {
        setObjectType('');
        setExternalId('');
        setLocalId(undefined);
      }}
    >
      {({ errors: server }) => (
        <>
          <FormField label="Pass" required error={check.errors.localId ?? server.localId}>
            {(p) => (
              <EntityPicker
                {...p}
                kind="pass"
                value={localId}
                onValueChange={setLocalId}
                placeholder="Search passes"
              />
            )}
          </FormField>
          <FormField
            label="Object type"
            required
            error={check.errors.objectType ?? server.objectType}
          >
            {(p) => (
              <Input
                {...p}
                value={objectType}
                onChange={(e) => setObjectType(e.target.value)}
                autoComplete="off"
              />
            )}
          </FormField>
          <FormField
            label="Record id"
            required
            error={check.errors.externalId ?? server.externalId}
          >
            {(p) => (
              <Input
                {...p}
                value={externalId}
                onChange={(e) => setExternalId(e.target.value)}
                autoComplete="off"
              />
            )}
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
