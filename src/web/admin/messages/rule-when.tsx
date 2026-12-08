import { CalendarMinus2, CalendarPlus, ScanLine } from 'lucide-react';
import { RULE_COPY } from '@/shared/copy/message-rules.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { zoneOptions } from '../../lib/timezones.ts';
import {
  ChoiceGroup,
  Combobox,
  DependentSettings,
  FormField,
  Input,
  Label,
  NumberField,
  SegmentedControl,
  Select,
  SwitchRow,
} from '../../ui/index.ts';
import type { FieldDef } from '../passes/schema-form/index.ts';
import { InfoTip } from './info-tip.tsx';
import {
  keyLabel,
  LAST_SCAN,
  type RuleField,
  type RuleState,
  type RuleTrigger,
  triggerOf,
} from './rule-state.ts';

type Patch = (patch: Partial<RuleState>) => void;

/** "7 [days] [before] [Expiry]", every year, and the time of day. */
export function RuleWhen({
  state,
  onChange,
  fields,
  errors,
}: {
  state: RuleState;
  onChange: Patch;
  /** The inputs every chosen template has. */
  fields: readonly FieldDef[];
  errors: Partial<Record<RuleField, string>>;
}) {
  const dates = fields.filter((f) => f.widget === 'date' || f.widget === 'datetime');
  const anchors = [
    ...dates.map((f) => ({ value: f.key, label: f.label })),
    ...(state.anchor && state.anchor !== LAST_SCAN && !dates.some((f) => f.key === state.anchor)
      ? [{ value: state.anchor, label: keyLabel(state.anchor) }]
      : []),
  ];
  const lastScan = state.anchor === LAST_SCAN;
  const anchorField = dates.find((f) => f.key === state.anchor);
  const hoursOk = anchorField?.widget === 'datetime';
  const pick = (anchor: string) =>
    onChange({
      anchor,
      ...(dates.find((f) => f.key === anchor)?.widget === 'datetime'
        ? {}
        : { unit: 'day' as const }),
    });
  const trigger = (next: RuleTrigger) => {
    if (next === 'lastScan')
      return onChange({
        anchor: LAST_SCAN,
        unit: 'day',
        when: 'after',
        yearly: false,
        amount: Math.max(state.amount ?? 1, 1),
      });
    onChange({ when: next, ...(lastScan ? { anchor: dates[0]?.key ?? '' } : {}) });
  };
  return (
    <div data-tour="rule-when" className="flex flex-col gap-4">
      <ChoiceGroup
        idPrefix="rule-trigger"
        label="Send"
        layout="tiles"
        columns={3}
        sections={[
          {
            options: [
              { value: 'before', label: 'Before a date', icon: CalendarMinus2 },
              { value: 'after', label: 'After a date', icon: CalendarPlus },
              { value: 'lastScan', label: 'After last visit', icon: ScanLine },
            ],
          },
        ]}
        value={triggerOf(state)}
        onChange={trigger}
      />
      <div
        className={`grid gap-3 @lg:items-start ${lastScan ? '@lg:grid-cols-[auto_1fr]' : '@lg:grid-cols-[auto_1fr_1.4fr]'}`}
      >
        <FormField label="Amount" error={errors.offset}>
          {(c) => (
            <NumberField
              {...c}
              min={lastScan ? 1 : 0}
              max={366}
              className="w-full @lg:w-24"
              value={state.amount}
              onValueChange={(amount) => onChange({ amount })}
            />
          )}
        </FormField>
        <div className="flex flex-col">
          <Label className="mb-2">
            Unit
            {state.anchor && !hoursOk && !lastScan ? (
              <InfoTip text={RULE_COPY.hoursNeedDateTime} />
            ) : null}
          </Label>
          <SegmentedControl
            label="Unit"
            options={[
              { value: 'day', label: 'days' },
              { value: 'hour', label: 'hours', disabled: !hoursOk || lastScan },
            ]}
            value={state.unit}
            onValueChange={(unit) => onChange({ unit })}
          />
        </div>
        {lastScan ? null : (
          <FormField label="Counting from" error={errors.anchor}>
            {(c) => (
              <Select
                {...c}
                placeholder="Choose a date"
                options={anchors}
                value={state.anchor || undefined}
                onValueChange={pick}
              />
            )}
          </FormField>
        )}
      </div>
      {lastScan ? null : (
        <SwitchRow
          label="Every year"
          help={errors.yearly}
          checked={state.yearly}
          disabled={state.unit !== 'day'}
          onCheckedChange={(yearly) => onChange({ yearly })}
        />
      )}
      <DependentSettings open={state.unit === 'day'}>
        <div className="grid gap-3 @md:grid-cols-2">
          <FormField label="Send at" error={errors.sendAt}>
            {(c) => (
              <Input
                {...c}
                type="time"
                value={state.sendAt}
                onChange={(e) => onChange({ sendAt: e.target.value })}
              />
            )}
          </FormField>
          <FormField label="Time zone">
            {(c) => (
              <Combobox
                id={c.id}
                searchPlaceholder="Find a city"
                options={zoneOptions()}
                value={state.timeZone || DEFAULT_TIME_ZONE}
                onValueChange={(timeZone) => onChange({ timeZone })}
              />
            )}
          </FormField>
        </div>
      </DependentSettings>
    </div>
  );
}
