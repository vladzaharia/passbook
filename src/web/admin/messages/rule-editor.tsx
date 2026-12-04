import { useMemo, useState } from 'react';
import type { MessageRuleDto } from '@/shared/contracts/message-rules.ts';
import { RULE_COPY } from '@/shared/copy/message-rules.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { useSeededZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useDebounced } from '../../lib/debounce.ts';
import { useOrgOptions } from '../../lib/search.ts';
import { Button, Callout, toast, useWizard, WizardDialog } from '../../ui/index.ts';
import { useTemplates } from '../templates/api.ts';
import { useTemplateDetails } from './audience.tsx';
import { commonFields } from './common-fields.ts';
import { RuleReview } from './rule-review.tsx';
import {
  bodyOf,
  INITIAL_RULE,
  messageSummary,
  passesSummary,
  type RuleState,
  stateOfRule,
} from './rule-state.ts';
import {
  RULE_FIELD_STEP,
  RULE_HINTS,
  RULE_STEPS,
  StepMessage,
  StepPasses,
  stepErrors,
  whenSummary,
} from './rule-steps.tsx';
import { RuleWhen } from './rule-when.tsx';
import { isRuleStale, useRuleActions, useRulePreview, useRules } from './rules-api.ts';

/** Create (four steps) or edit (the same steps, any order) an automatic message. */
export function RuleEditor({
  orgId,
  rule: opened,
  onClose,
}: {
  orgId: string;
  rule?: MessageRuleDto | undefined;
  onClose: () => void;
}) {
  // The rule as last read; Reload on a stale save replaces it without leaving the step.
  const [rule, setRule] = useState(opened);
  const [stale, setStale] = useState(false);
  const rules = useRules(orgId);
  const initial = useMemo(
    () => (rule ? stateOfRule(rule) : { ...INITIAL_RULE, timeZone: DEFAULT_TIME_ZONE }),
    [rule],
  );
  const [state, setState] = useState<RuleState>(initial);
  useSeededZone(rule ? undefined : orgId, (from, to) =>
    setState((s) => (s.timeZone === from ? { ...s, timeZone: to } : s)),
  );
  const orgItem = useOrgOptions().data?.items.find((o) => o.id === orgId);
  const org = orgItem
    ? { id: orgItem.id, name: orgItem.name, accent: orgItem.branding.accent ?? null }
    : undefined;
  const templates = useTemplates({ orgId });
  const usable = useMemo(
    () =>
      (templates.data?.items ?? []).filter(
        (t) => (t.orgId === null || t.orgId === orgId) && t.status === 'active' && t.activeVersion,
      ),
    [orgId, templates.data],
  );
  const details = useTemplateDetails(usable, orgId);
  const names = usable.filter((t) => state.templateIds.includes(t.id)).map((t) => t.name);
  const chosen = state.templateIds.flatMap((id) => details.get(id) ?? []);
  const fields = useMemo(() => commonFields(chosen), [chosen]);
  const byKey = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);
  const { body, errors } = bodyOf(orgId, state, byKey);
  const settled = useDebounced(body);
  const preview = useRulePreview(settled && body ? settled : undefined, rule?.id);
  const actions = useRuleActions(orgId);
  const changed = JSON.stringify(state) !== JSON.stringify(initial);
  const resuming = rule?.state === 'paused';
  const pending = actions.create.isPending || actions.update.isPending;

  const w = useWizard({
    open: true,
    mode: rule ? 'edit' : 'create',
    steps: RULE_STEPS.map((s) => ({
      ...s,
      heading: s.id === 'review' && rule ? 'Check and save' : s.heading,
      summary:
        s.id === 'passes'
          ? passesSummary(names)
          : s.id === 'when'
            ? whenSummary(state, fields)
            : s.id === 'message'
              ? messageSummary(state.message)
              : undefined,
    })),
    errors: stepErrors(errors),
    hints: RULE_HINTS,
    fieldStep: RULE_FIELD_STEP,
    // Saving a paused rule turns it back on, so that counts as a change.
    dirty: changed || resuming,
    onFinish: async () => {
      if (!body) return;
      if (rule) {
        try {
          await actions.update.mutateAsync({
            id: rule.id,
            body: { ...body, version: rule.version },
          });
        } catch (cause) {
          // The notice says it; the wizard stays on its step.
          if (!isRuleStale(cause)) throw cause;
          setStale(true);
          return;
        }
      } else await actions.create.mutateAsync(body);
      toast.success('Saved');
      onClose();
    },
  });
  const reload = async () => {
    const fresh = (await rules.refetch()).data?.items.find((r) => r.id === rule?.id);
    if (!fresh) {
      toast.error('This message was deleted.', 'Could not reload');
      onClose();
      return;
    }
    setRule(fresh);
    setState(stateOfRule(fresh));
    setStale(false);
  };
  const change = (patch: Partial<RuleState>) => {
    setState((s) => ({ ...s, ...patch }));
    w.clearServer();
  };
  const toggle = (id: string, on: boolean) =>
    change({
      templateIds: on ? [...state.templateIds, id] : state.templateIds.filter((x) => x !== id),
      // Conditions name inputs the remaining templates may not have.
      match: [],
    });

  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={rule ? 'Edit automatic message' : 'New automatic message'}
      wizard={w}
      dirty={changed}
      finishLabel={rule ? (resuming ? 'Save and resume' : 'Save') : 'Create message'}
      busy={pending}
      notice={
        <>
          {stale ? (
            <Callout
              tone="warning"
              actionsAside
              actions={
                <Button
                  variant="outline"
                  size="sm"
                  loading={rules.isFetching}
                  onClick={() => void reload()}
                >
                  Reload
                </Button>
              }
            >
              {RULE_COPY.stale}
            </Callout>
          ) : null}
          {rule?.pausedCode ? (
            <Callout tone="warning">{RULE_COPY.paused[rule.pausedCode]}</Callout>
          ) : null}
        </>
      }
    >
      {w.id === 'passes' ? (
        <StepPasses
          orgId={orgId}
          state={state}
          change={change}
          fields={fields}
          errors={w.errors}
          templates={usable}
          loading={templates.isPending}
          details={details}
          onToggle={toggle}
        />
      ) : null}
      {w.id === 'when' ? (
        <RuleWhen state={state} onChange={change} fields={fields} errors={w.errors} />
      ) : null}
      {w.id === 'message' ? (
        <StepMessage state={state} change={change} errors={w.errors} org={org} />
      ) : null}
      {w.id === 'review' ? (
        <RuleReview
          state={state}
          fields={fields}
          names={names}
          org={org}
          editing={Boolean(rule)}
          preview={{
            data: preview.data,
            blocked: !body,
            loading: preview.isFetching,
            error: preview.isError ? preview.error : undefined,
            retry: () => void preview.refetch(),
          }}
          onEdit={w.go}
        />
      ) : null}
    </WizardDialog>
  );
}
