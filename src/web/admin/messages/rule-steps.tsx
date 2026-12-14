import { BROADCAST_MESSAGE_MAX } from '@/shared/contracts/broadcasts.ts';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';
import { ruleSummary } from '@/shared/copy/message-rules.ts';
import { FormField, Input, Select, Textarea } from '../../ui/index.ts';
import type { FieldDef } from '../passes/schema-form/index.ts';
import { InfoTip } from './info-tip.tsx';
import { CLEAR_CHOICES } from './labels.ts';
import { LockScreenNotice } from './lock-screen.tsx';
import { MatchEditor } from './match-editor.tsx';
import { QuickMessages } from './quick-messages.tsx';
import { keyLabel, LAST_SCAN, type RuleField, type RuleState } from './rule-state.ts';
import { TemplateChoices } from './template-choices.tsx';

export const RULE_STEPS = [
  { id: 'passes', title: 'Passes', heading: 'Pick the passes' },
  { id: 'when', title: 'When', heading: 'Set when it sends' },
  { id: 'message', title: 'Message', heading: 'Write the message' },
  { id: 'review', title: 'Review', heading: 'Check and create' },
] as const;
export type RuleStepId = (typeof RULE_STEPS)[number]['id'];

export const RULE_HINTS: Partial<Record<RuleStepId, string>> = {
  passes: 'Name it, pick passes.',
  when: 'Set the timing.',
  message: 'Write a message.',
};

/** Where a server field is fixed. */
export const RULE_FIELD_STEP: Record<string, RuleStepId> = {
  name: 'passes',
  templateIds: 'passes',
  match: 'passes',
  anchor: 'when',
  offset: 'when',
  yearly: 'when',
  sendAt: 'when',
  timeZone: 'when',
  message: 'message',
  clearAfter: 'message',
};

type Errors = Partial<Record<RuleField, string>>;

/** The draft's problems, grouped by the step that fixes them. */
export function stepErrors(errors: Errors): Partial<Record<RuleStepId, Errors>> {
  const pick = (...keys: RuleField[]) => {
    const found: Errors = {};
    for (const k of keys) if (errors[k]) found[k] = errors[k];
    return Object.keys(found).length ? found : undefined;
  };
  return {
    passes: pick('name', 'templates', 'match'),
    when: pick('anchor', 'offset', 'sendAt', 'yearly'),
    message: pick('message'),
  };
}

export function whenSummary(state: RuleState, fields: readonly FieldDef[]): string | undefined {
  if (!state.anchor || state.amount === null) return undefined;
  return ruleSummary({
    anchorLabel:
      state.anchor === LAST_SCAN
        ? 'the last scan'
        : (fields.find((f) => f.key === state.anchor)?.label ?? keyLabel(state.anchor)),
    offset: { amount: state.amount, unit: state.unit, when: state.when },
    yearly: state.yearly,
    sendAt: state.sendAt,
  });
}

type Patch = (patch: Partial<RuleState>) => void;
type ErrorMap = Record<string, string | undefined>;

export function StepPasses({
  orgId,
  state,
  change,
  fields,
  errors,
  templates,
  loading,
  details,
  onToggle,
}: {
  orgId: string;
  state: RuleState;
  change: Patch;
  fields: readonly FieldDef[];
  errors: ErrorMap;
  templates: readonly TemplateSummaryDto[];
  loading: boolean;
  details: ReadonlyMap<string, { manifest: unknown }>;
  onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <div data-tour="rule-passes" className="flex flex-col gap-4">
      <FormField label="Name" required error={errors.name}>
        {(c) => (
          <Input
            {...c}
            data-autofocus
            maxLength={80}
            value={state.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        )}
      </FormField>
      <TemplateChoices
        orgId={orgId}
        templates={templates}
        loading={loading}
        details={details}
        chosen={state.templateIds}
        needsMessage
        onToggle={onToggle}
        error={errors.templates ?? errors.templateIds}
      />
      <MatchEditor
        fields={fields}
        value={state.match}
        onChange={(match) => change({ match })}
        error={errors.match}
      />
    </div>
  );
}

export function StepMessage({
  state,
  change,
  errors,
  org,
}: {
  state: RuleState;
  change: Patch;
  errors: ErrorMap;
  org: { id: string; name: string; accent: string | null } | undefined;
}) {
  return (
    <div data-tour="rule-message" className="flex flex-col gap-4">
      <FormField
        label={
          <>
            Text
            <InfoTip text="Keep private details out." />
          </>
        }
        required
        error={errors.message}
        help={`${state.message.length} of ${BROADCAST_MESSAGE_MAX}`}
      >
        {(c) => (
          <Textarea
            {...c}
            data-tour="rule-text"
            data-autofocus
            rows={3}
            maxLength={BROADCAST_MESSAGE_MAX}
            value={state.message}
            onChange={(e) => change({ message: e.target.value })}
          />
        )}
      </FormField>
      <QuickMessages value={state.message} onPick={(message) => change({ message })} />
      <FormField label="Clear after" error={errors.clearAfter}>
        {(c) => (
          <Select
            {...c}
            options={CLEAR_CHOICES.map(({ value, label }) => ({ value, label }))}
            value={state.clear}
            onValueChange={(clear) => change({ clear })}
          />
        )}
      </FormField>
      {org && state.message.trim() ? (
        <LockScreenNotice org={org} text={state.message.trim()} />
      ) : null}
    </div>
  );
}
