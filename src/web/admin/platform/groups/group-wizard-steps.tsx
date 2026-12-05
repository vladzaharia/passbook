import { GROUP_COPY, groupName } from '@/shared/copy/idp-platform.ts';
import { AddRow, FormField, Input, RepeatCard, useRepeatCards } from '@/web/ui/index.ts';
import { useOrgNames } from '../../orgs/queries.ts';
import { InfoTip } from './info-tip.tsx';
import { RoleChips, RuleOrgPicker, rolesText } from './rule-fields.tsx';
import { type GroupForm, MAX_RULES } from './use-group-form.ts';

export function StepName({
  form,
  errors,
}: {
  form: GroupForm;
  errors: Record<string, string | undefined>;
}) {
  return (
    <>
      <FormField label="Name" required error={errors.friendlyName ?? errors.name}>
        {(control) => (
          <Input
            {...control}
            data-autofocus
            autoComplete="off"
            maxLength={50}
            placeholder="Partner apps"
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
          />
        )}
      </FormField>
      <FormField
        label={
          <span className="flex items-center justify-between gap-2">
            <span>
              Key
              <InfoTip label="About the key">
                Apps see it as the group's Polaris ID name. {GROUP_COPY.keyFixed}
              </InfoTip>
            </span>
            <code className="truncate font-mono text-xs font-normal text-fg-muted">
              {groupName(form.key || 'key')}
            </code>
          </span>
        }
        required
        error={errors.key}
      >
        {(control) => (
          <Input
            {...control}
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            className="font-mono"
            value={form.key}
            onChange={(event) => form.setKey(event.target.value)}
          />
        )}
      </FormField>
    </>
  );
}

/** Org rules, optional: members of the org join; add people by hand after creating. */
export function StepRules({
  form,
  errors,
}: {
  form: GroupForm;
  errors: Record<string, string | undefined>;
}) {
  const orgName = useOrgNames();
  const cards = useRepeatCards(form.rules.map((r) => r.id));
  const full = form.rules.length >= MAX_RULES;
  return (
    <>
      {form.rules.length === 0 ? (
        <p className="text-sm text-fg-muted">{GROUP_COPY.noRules}</p>
      ) : null}
      {form.rules.map((rule, i) => {
        const unset = !rule.orgId;
        return (
          <RepeatCard
            key={rule.id}
            n={i + 1}
            title={unset ? undefined : orgName(rule.orgId)}
            placeholder={`Rule ${i + 1}`}
            summary={unset ? [] : [rolesText(rule.orgRoles)]}
            open={cards.isOpen(rule.id)}
            onToggle={() => cards.toggle(rule.id)}
            onRemove={() => {
              cards.removed(rule.id);
              form.removeRule(rule.id);
            }}
            invalid={unset && Boolean(errors.rules)}
            autoFocus={cards.isFresh(rule.id)}
          >
            <FormField label="Organization" error={unset ? errors.rules : undefined}>
              {(control) => (
                <RuleOrgPicker
                  {...control}
                  value={rule.orgId || undefined}
                  onValueChange={(orgId) => form.setRule(rule.id, { orgId })}
                  taken={form.rules.filter((r) => r.id !== rule.id).map((r) => r.orgId)}
                />
              )}
            </FormField>
            <RoleChips
              value={rule.orgRoles}
              onChange={(orgRoles) => form.setRule(rule.id, { orgRoles })}
            />
          </RepeatCard>
        );
      })}
      {full ? (
        <p className="text-sm text-fg-muted">A group takes {MAX_RULES} org rules at most.</p>
      ) : (
        <AddRow label="Add rule" onAdd={() => cards.added(form.addRule())} />
      )}
    </>
  );
}
