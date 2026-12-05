import { CircleX, Info, TriangleAlert } from 'lucide-react';
import { INCIDENT_COMPONENT_ALL, INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { NOTICE_COMPONENT, NOTICE_IMPACT, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import { ChoiceGroup, FormField, Input, Select, Textarea } from '@/web/ui/index.ts';
import {
  type IncidentDraft,
  type IncidentForm,
  NOTE_MAX,
  type OpenStatus,
  TITLE_MAX,
} from './use-incident-form.ts';

const COMPONENTS = [
  { value: 'all', label: INCIDENT_COMPONENT_ALL },
  ...Object.entries(NOTICE_COMPONENT).map(([value, label]) => ({ value, label })),
];
const IMPACTS = (['notice', 'degraded', 'outage'] as const).map((value) => ({
  value,
  label: NOTICE_IMPACT[value],
  icon: { notice: Info, degraded: TriangleAlert, outage: CircleX }[value],
}));
const STATUSES = (['investigating', 'identified', 'monitoring'] as const).map((value) => ({
  value,
  label: NOTICE_STATUS[value],
}));

const Count = ({ n, max }: { n: number; max: number }) => (
  <span className="absolute top-0 right-0 text-xs text-fg-muted tabular-nums">
    {W.count(n, max)}
  </span>
);

/** Title, first update, component, impact and status. */
export function StepIncident({
  form,
  errors,
}: {
  form: IncidentForm;
  errors: Record<string, string | undefined>;
}) {
  const { draft, patch } = form;
  return (
    <>
      <div className="relative">
        <Count n={draft.title.trim().length} max={TITLE_MAX} />
        <FormField label={W.field.title} required error={errors.title}>
          {(p) => (
            <Input
              {...p}
              data-autofocus
              autoComplete="off"
              maxLength={TITLE_MAX}
              value={draft.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          )}
        </FormField>
      </div>
      <div className="relative">
        <Count n={draft.note.trim().length} max={NOTE_MAX} />
        <FormField label={W.field.note} required error={errors.note}>
          {(p) => (
            <Textarea
              {...p}
              rows={5}
              maxLength={NOTE_MAX}
              value={draft.note}
              onChange={(e) => patch({ note: e.target.value })}
            />
          )}
        </FormField>
      </div>
      <FormField label={W.field.component}>
        {(p) => (
          <Select
            id={p.id}
            options={COMPONENTS}
            value={draft.component}
            onValueChange={(v) => patch({ component: v as IncidentDraft['component'] })}
          />
        )}
      </FormField>
      <ChoiceGroup
        label={W.field.impact}
        layout="tiles"
        columns={3}
        idPrefix="incident-impact"
        sections={[{ options: IMPACTS }]}
        value={draft.impact}
        onChange={(impact) => patch({ impact })}
      />
      <ChoiceGroup<OpenStatus>
        label={W.field.status}
        layout="tiles"
        columns={3}
        idPrefix="incident-status"
        sections={[{ options: STATUSES }]}
        value={draft.status}
        onChange={(status) => patch({ status })}
      />
    </>
  );
}
