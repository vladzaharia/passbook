import { useMemo, useState } from 'react';
import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { useOrgList } from '@/web/admin/orgs/queries.ts';
import {
  CheckboxField,
  FormDialog,
  FormField,
  Input,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { type AdminIncident, useEditIncident } from '../queries.ts';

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
  onRefused: () => void;
  incident: AdminIncident;
}) {
  const edit = useEditIncident();
  const directory = useOrgList();
  const start = useMemo(() => incident.orgs.map((o) => o.id), [incident.orgs]);
  const [picked, setPicked] = useState<string[]>();
  const [query, setQuery] = useState('');
  const chosen = picked ?? start;
  const check = useFormErrors(chosen.length === 0 ? { orgs: O.atLeastOne } : {});
  // An org the incident already holds shows even when the directory page does not list it.
  const all = useMemo(() => {
    const byId = new Map(incident.orgs.map((o) => [o.id, o.name]));
    for (const o of directory.data?.items ?? [])
      if (!o.personal || byId.has(o.id)) byId.set(o.id, o.name);
    return [...byId]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [directory.data, incident.orgs]);
  const shown = all.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (id: string, on: boolean) =>
    setPicked(on ? [...chosen, id] : chosen.filter((x) => x !== id));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={O.title}
      submitLabel={O.submit}
      check={check}
      dirty={picked !== undefined}
      onClose={() => {
        setPicked(undefined);
        setQuery('');
      }}
      onSubmit={async () => {
        try {
          await edit.mutateAsync({ id: incident.id, orgIds: chosen });
        } catch (cause) {
          onRefused();
          throw cause;
        }
        toast.success(O.done);
        onOpenChange(false);
      }}
    >
      {({ errors }) => (
        <FormField label={O.field} error={check.errors.orgs ?? Object.values(errors)[0]}>
          {(p) => (
            <div className="flex flex-col gap-2">
              <Input
                {...p}
                type="search"
                aria-label={O.search}
                placeholder={O.search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <ul className="max-h-64 overflow-y-auto rounded-md border border-border p-2">
                {shown.length === 0 ? (
                  <li className="p-2 text-sm text-fg-muted">{O.none}</li>
                ) : null}
                {shown.map((o) => (
                  <li key={o.id}>
                    <CheckboxField
                      label={o.name}
                      checked={chosen.includes(o.id)}
                      onCheckedChange={(on) => toggle(o.id, on === true)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </FormField>
      )}
    </FormDialog>
  );
}
