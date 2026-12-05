import {
  FilePenLine,
  Layers,
  LifeBuoy,
  type LucideIcon,
  Plug,
  Printer,
  ScanLine,
  Send,
  SlidersHorizontal,
  Tablet,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { SUBSCRIBABLE_EVENT_TYPES, WEBHOOK_MAX_TEMPLATES } from '@/shared/contracts/webhooks.ts';
import { pluralize } from '../../../lib/format.ts';
import { CheckboxField, ChoiceGroup, SectionHead } from '../../../ui/index.ts';
import { EVENT_GROUP, EVENT_GROUPS, EVENT_LABEL } from '../../../ui/webhooks/labels.ts';
import type { TemplateChoices } from './event-fields.tsx';
import { EVENT_SETS, setOf } from './event-sets.ts';
import type { FormErrors, FormState, SubscribableEventType } from './form-state.ts';
import { InfoTip } from './info-tip.tsx';

const CUSTOM = 'custom';
const SET_ICON: Record<string, LucideIcon> = {
  all: Layers,
  changes: FilePenLine,
  wallet: Wallet,
  scans: ScanLine,
  delivery: Send,
  connections: Plug,
  help: LifeBuoy,
  devices: Tablet,
  printing: Printer,
  [CUSTOM]: SlidersHorizontal,
};

type Patch = (patch: Partial<FormState>) => void;

/** Quick picks as tiles; Custom opens the per-event list. */
function EventPicks({
  form,
  onChange,
  errors,
}: {
  form: FormState;
  onChange: Patch;
  errors: FormErrors;
}) {
  const [custom, setCustom] = useState(() => !setOf(form.eventTypes));
  const set = setOf(form.eventTypes);
  const toggle = (type: SubscribableEventType, on: boolean) =>
    onChange({
      eventTypes: on
        ? SUBSCRIBABLE_EVENT_TYPES.filter((t) => t === type || form.eventTypes.includes(t))
        : form.eventTypes.filter((t) => t !== type),
    });
  return (
    <div className="flex flex-col gap-3">
      <ChoiceGroup
        idPrefix="outbound-events"
        label="Events"
        hideLabel
        layout="tiles"
        columns={3}
        error={custom ? undefined : errors.eventTypes}
        sections={[
          {
            options: [
              ...EVENT_SETS.map((s) => ({
                value: s.id,
                label: s.label,
                line: pluralize(s.types.length, 'event'),
                icon: SET_ICON[s.id] ?? Layers,
              })),
              {
                value: CUSTOM,
                label: 'Custom',
                line: custom ? pluralize(form.eventTypes.length, 'event') : 'Pick each',
                icon: SET_ICON[CUSTOM] ?? Layers,
              },
            ],
          },
        ]}
        value={custom || !set ? CUSTOM : set.id}
        onChange={(id) => {
          const picked = EVENT_SETS.find((s) => s.id === id);
          setCustom(!picked);
          if (picked) onChange({ eventTypes: [...picked.types] });
        }}
      />
      {custom ? (
        <fieldset
          aria-invalid={errors.eventTypes ? true : undefined}
          aria-describedby={errors.eventTypes ? 'events-error' : undefined}
          className="grid gap-x-6 gap-y-3 rounded-lg border border-border bg-surface-sunken p-3 @md:grid-cols-2"
        >
          <legend className="sr-only">Each event</legend>
          {EVENT_GROUPS.map((group) => (
            <fieldset key={group} className="flex min-w-0 flex-col">
              <legend className="mb-0.5 text-xs font-medium tracking-wide text-fg-muted uppercase">
                {group}
              </legend>
              {SUBSCRIBABLE_EVENT_TYPES.filter((t) => EVENT_GROUP[t] === group).map((t) => (
                <CheckboxField
                  key={t}
                  label={EVENT_LABEL[t]}
                  checked={form.eventTypes.includes(t)}
                  onCheckedChange={(on) => toggle(t, on === true)}
                />
              ))}
            </fieldset>
          ))}
        </fieldset>
      ) : null}
      {errors.eventTypes ? (
        <p id="events-error" role="alert" className="text-xs text-danger">
          {errors.eventTypes}
        </p>
      ) : null}
    </div>
  );
}

/** All templates, or up to the limit of them. Nothing to choose when the person cannot list them. */
function TemplatePicks({
  form,
  onChange,
  errors,
  templates,
}: {
  form: FormState;
  onChange: Patch;
  errors: FormErrors;
  templates: TemplateChoices;
}) {
  const full = form.templateIds.length >= WEBHOOK_MAX_TEMPLATES;
  return (
    <div className="flex flex-col gap-2">
      <ChoiceGroup
        idPrefix="outbound-templates"
        label="Templates"
        hideLabel
        sections={[
          {
            options: [
              { value: 'all', label: 'All templates' },
              { value: 'selected', label: 'Selected' },
            ],
          },
        ]}
        value={form.templateMode}
        onChange={(m) => onChange({ templateMode: m === 'selected' ? 'selected' : 'all' })}
      />
      {form.templateMode === 'selected' ? (
        <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-sunken p-3">
          {templates.loading ? (
            <p role="status" className="text-sm text-fg-muted">
              Loading templates…
            </p>
          ) : templates.items.length === 0 ? (
            <p className="text-sm text-fg-muted">No templates yet.</p>
          ) : (
            <div className="flex max-h-48 flex-col overflow-y-auto">
              {templates.items.map((t) => {
                const on = form.templateIds.includes(t.id);
                return (
                  <CheckboxField
                    key={t.id}
                    label={t.name}
                    disabled={!on && full}
                    checked={on}
                    onCheckedChange={(next) =>
                      onChange({
                        templateIds:
                          next === true
                            ? [...form.templateIds, t.id]
                            : form.templateIds.filter((id) => id !== t.id),
                      })
                    }
                  />
                );
              })}
            </div>
          )}
          <p className={errors.templateIds ? 'text-xs text-danger' : 'text-xs text-fg-muted'}>
            {errors.templateIds ?? `${form.templateIds.length} of ${WEBHOOK_MAX_TEMPLATES}`}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** The Events step: quick picks, each event on Custom, and the templates the endpoint is limited to. */
export function OutboundEvents({
  form,
  onChange,
  errors,
  templates,
}: {
  form: FormState;
  onChange: Patch;
  errors: FormErrors;
  templates: TemplateChoices;
}) {
  const pickTemplates = templates.canList || form.templateIds.length > 0;
  return (
    <div className="flex flex-col gap-5">
      <SectionHead icon={Send} title="Events" id="outbound-events-head">
        <EventPicks form={form} onChange={onChange} errors={errors} />
      </SectionHead>
      {pickTemplates ? (
        <section aria-labelledby="outbound-templates-head" className="flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <h4 id="outbound-templates-head" className="text-sm font-semibold text-fg-strong">
              Templates
            </h4>
            <InfoTip label="About templates">
              Only passes made from these templates send events. Up to {WEBHOOK_MAX_TEMPLATES}.
            </InfoTip>
          </div>
          <TemplatePicks form={form} onChange={onChange} errors={errors} templates={templates} />
        </section>
      ) : null}
    </div>
  );
}
