import { useState } from 'react';
import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { FormDialog, toast, useFormErrors } from '@/web/ui/index.ts';
import { OrgPicker, type PickedOrg } from '../org-picker.tsx';
import { type AdminIncident, useEditIncident } from '../queries.ts';
import type { OnRefused } from './rules.ts';

const O = INCIDENT_DETAIL.orgsDialog;

/** Change which organizations an open, targeted incident reaches; at least one stays. */
export function OrgsDialog({
  open,
  onOpenChange,
  onRefused,
  incident,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefused: OnRefused;
  incident: AdminIncident;
}) {
  const edit = useEditIncident();
  const [picked, setPicked] = useState<PickedOrg[]>();
  const chosen = picked ?? incident.orgs;
  const check = useFormErrors(chosen.length === 0 ? { orgs: O.atLeastOne } : {});
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={O.title}
      submitLabel={O.submit}
      check={check}
      dirty={picked !== undefined}
      onClose={() => setPicked(undefined)}
      onSubmit={async () => {
        try {
          await edit.mutateAsync({ id: incident.id, orgIds: chosen.map((o) => o.id) });
        } catch (cause) {
          onRefused(cause);
          throw cause;
        }
        toast.success(O.done);
        onOpenChange(false);
      }}
    >
      {({ errors }) => (
        <OrgPicker
          value={chosen}
          onChange={setPicked}
          error={check.errors.orgs ?? Object.values(errors)[0]}
        />
      )}
    </FormDialog>
  );
}
