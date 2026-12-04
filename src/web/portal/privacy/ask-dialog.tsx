import { useMemo, useState } from 'react';
import type { DataRequestKind } from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_COPY, PRIVACY_COPY } from '@/shared/copy/privacy.ts';
import {
  Callout,
  FormDialog,
  FormField,
  SegmentedControl,
  Select,
  Textarea,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { useAskableOrgs, useAskRequest } from './queries.ts';

const KINDS = (['export', 'erasure'] as const).map((value) => ({
  value,
  label: DATA_REQUEST_COPY.kind[value],
}));

/** The organizations the holder can ask, from the server, once the dialog opens. */
function useAskable(open: boolean) {
  const query = useAskableOrgs(open);
  return useMemo(
    () => (query.data?.items ?? []).map((o) => ({ value: o.orgId, label: o.name })),
    [query.data],
  );
}

/** Asks one organization for a copy of the holder's data, or to delete it. */
export function AskDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const orgs = useAskable(open);
  const ask = useAskRequest();
  const [kind, setKind] = useState<DataRequestKind>('export');
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState('');
  const orgId = picked || (orgs.length === 1 ? (orgs[0]?.value ?? '') : '');
  const orgName = orgs.find((o) => o.value === orgId)?.label ?? '';
  const check = useFormErrors(orgId ? {} : { orgId: DATA_REQUEST_COPY.form.chooseOrg });

  async function submit() {
    await ask.mutateAsync({ orgId, kind, ...(note.trim() ? { note: note.trim() } : {}) });
    toast.success(DATA_REQUEST_COPY.toast.sent);
    onOpenChange(false);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={DATA_REQUEST_COPY.ask}
      dirty={note !== ''}
      check={check}
      onSubmit={submit}
      submitLabel={DATA_REQUEST_COPY.form.send}
      submitTone={kind === 'erasure' ? 'danger' : undefined}
      onClose={() => {
        setKind('export');
        setPicked('');
        setNote('');
      }}
    >
      {({ errors: server }) => (
        <>
          <SegmentedControl
            label={DATA_REQUEST_COPY.form.kind}
            block
            options={KINDS}
            value={kind}
            onValueChange={setKind}
          />
          <FormField
            label={DATA_REQUEST_COPY.form.organization}
            required
            error={check.errors.orgId ?? server.orgId}
          >
            {(p) => (
              <Select
                id={p.id}
                aria-describedby={p['aria-describedby']}
                aria-invalid={p['aria-invalid']}
                placeholder={
                  orgs.length === 0 ? DATA_REQUEST_COPY.noOrgs : DATA_REQUEST_COPY.form.choose
                }
                disabled={orgs.length === 0}
                options={orgs}
                value={orgId}
                onValueChange={setPicked}
              />
            )}
          </FormField>
          <FormField label={DATA_REQUEST_COPY.form.note} error={server.note}>
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </FormField>
          {kind === 'erasure' && orgName ? (
            <Callout tone="warning">{PRIVACY_COPY.requestDeleteConfirm(orgName)}</Callout>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
