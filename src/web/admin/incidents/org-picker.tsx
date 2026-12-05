import { useId, useState } from 'react';
import { INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { usePlatformOrgOptions } from '@/web/lib/search.ts';
import { CheckboxField, Input } from '@/web/ui/index.ts';

export const ORGS_MAX = 50;

export interface PickedOrg {
  id: string;
  name: string;
}

/**
 * A searchable multi-select of active organizations, 1 to 50: the one picker for the wizard and
 * the Edit organizations dialog. Source: the platform directory (personal organizations included).
 * Picked names survive a changed search, and show even when the directory does not list them.
 */
export function OrgPicker({
  value,
  onChange,
  error,
}: {
  value: PickedOrg[];
  onChange: (next: PickedOrg[]) => void;
  error: string | undefined;
}) {
  const [term, setTerm] = useState('');
  const errorId = useId();
  const query = term.trim();
  const found = usePlatformOrgOptions(true, query);
  const listed = found.data?.items ?? [];
  const rows: PickedOrg[] = [...listed];
  if (query === '') for (const o of value) if (!rows.some((r) => r.id === o.id)) rows.push(o);
  const on = (id: string) => value.some((o) => o.id === id);
  const toggle = (org: PickedOrg, checked: boolean) =>
    onChange(
      checked ? [...value, { id: org.id, name: org.name }] : value.filter((o) => o.id !== org.id),
    );
  const full = value.length >= ORGS_MAX;

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
    >
      <legend className="mb-2 flex w-full items-baseline justify-between text-sm font-medium text-fg">
        <span>{W.field.orgs}</span>
        <span className="text-xs font-normal text-fg-muted tabular-nums">
          {W.count(value.length, ORGS_MAX)}
        </span>
      </legend>
      <Input
        type="search"
        aria-label={W.field.search}
        placeholder={W.field.search}
        autoComplete="off"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {rows.map((org) => {
          const checked = on(org.id);
          return (
            <li key={org.id}>
              <CheckboxField
                className="px-3 py-1.5"
                label={org.name}
                checked={checked}
                disabled={!checked && full}
                onCheckedChange={(c) => toggle(org, c === true)}
              />
            </li>
          );
        })}
        {rows.length === 0 && !found.isPending ? (
          <li className="px-3 py-3 text-sm text-fg-muted">{W.noOrgs}</li>
        ) : null}
      </ul>
      {error ? (
        <p id={errorId} className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
