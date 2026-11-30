import { FormField, Input, SwitchRow, WizardReview } from '@/web/ui/index.ts';
import { ColorField } from '../orgs/color-field.tsx';
import type { NewBrandForm, StepId } from './new-brand-form.ts';

const PASS_COLORS = [
  ['background', 'Background'],
  ['foreground', 'Text'],
  ['label', 'Labels'],
] as const;

export function StepLook({
  form,
  errors,
}: {
  form: NewBrandForm;
  errors: Partial<Record<string, string>>;
}) {
  return (
    <>
      <FormField label="Brand name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            autoComplete="off"
            placeholder="Northside Kids"
            value={form.name}
            maxLength={80}
            onChange={(e) => form.setName(e.target.value)}
          />
        )}
      </FormField>
      <ColorField
        label="Accent"
        value={form.accent}
        fallback="#0f766e"
        empty="Default"
        error={errors.accent}
        onChange={form.setAccent}
      />
      {PASS_COLORS.map(([key, label]) => (
        <ColorField
          key={key}
          label={label}
          value={form.colors[key]}
          fallback="#ffffff"
          empty="Template"
          error={errors[key]}
          onChange={(v) => form.setColor(key, v)}
        />
      ))}
    </>
  );
}

export function StepIdentity({ form }: { form: NewBrandForm }) {
  return (
    <>
      <FormField label="Handle">
        {(p) => <Input {...p} readOnly value={form.handle ?? ''} className="font-mono" />}
      </FormField>
      <SwitchRow label="Apple ID" checked={form.apple} onCheckedChange={form.setApple} />
    </>
  );
}

export function BrandReview({
  form,
  onEdit,
}: {
  form: NewBrandForm;
  onEdit: (step: StepId) => void;
}) {
  const set = PASS_COLORS.filter(([k]) => form.colors[k]).map(([k, l]) => `${l} ${form.colors[k]}`);
  return (
    <WizardReview<StepId>
      onEdit={onEdit}
      sections={[
        {
          id: 'look',
          title: 'Name and look',
          items: [
            { label: 'Name', value: form.name.trim() },
            { label: 'Accent', value: form.accent || 'Default' },
            { label: 'Pass colours', value: set.length ? set.join(', ') : 'Template' },
          ],
        },
        {
          id: 'identity',
          title: 'Identity',
          items: [
            { label: 'Handle', value: form.handle ?? '' },
            { label: 'Apple ID', value: form.apple ? 'Create' : 'Not now' },
          ],
        },
      ]}
    />
  );
}
