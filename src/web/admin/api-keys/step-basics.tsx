import { Building2, Server, User } from 'lucide-react';
import { ChoiceGroup, FormField, Input } from '@/web/ui/index.ts';
import type { KeyForm } from './use-key-form.ts';

const KINDS = [
  { value: 'service', label: 'Service', line: 'For an integration.', icon: Server },
  { value: 'personal', label: 'Personal', line: 'Acts as you. 90 days at most.', icon: User },
] as const;

/** Name and type; the organization is fixed by the page, so it is a fact, not a choice. */
export function StepBasics({
  form,
  orgId,
  orgName,
  errors,
}: {
  form: KeyForm;
  orgId: string | null;
  orgName: string;
  errors: Record<string, string | undefined>;
}) {
  const reach = orgId !== null ? orgName : form.onPlatform ? 'Platform' : 'All organizations';
  return (
    <>
      <FormField label="Name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            data-tour="ak-name"
            autoComplete="off"
            placeholder="Box office sync"
            value={form.name}
            onChange={(e) => form.setName(e.target.value)}
          />
        )}
      </FormField>
      {orgId === null || form.cap ? null : (
        <ChoiceGroup
          idPrefix="key-kind"
          label="Type"
          error={errors.kind}
          value={form.kind}
          onChange={form.changeKind}
          sections={[{ options: KINDS }]}
        />
      )}
      <div className="flex min-h-11 items-center gap-3 rounded-lg border border-border bg-surface-sunken px-3 py-2">
        <Building2 aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1 text-sm font-medium break-words text-fg-strong">
          {reach}
        </span>
        <span className="text-xs text-fg-muted">Organization</span>
      </div>
      {errors.orgId ? <p className="text-xs text-danger">{errors.orgId}</p> : null}
    </>
  );
}
