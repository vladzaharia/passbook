import { Hourglass, Paintbrush, Palette, Tag } from 'lucide-react';
import { ENTITY } from '@/web/lib/entities.ts';
import {
  ChoiceGroup,
  FormField,
  Input,
  type ReviewConsequence,
  SectionHead,
  WizardReview,
} from '@/web/ui/index.ts';
import { ColorField } from '../orgs/color-field.tsx';
import { InfoTip } from './info-tip.tsx';
import type { NewBrandForm, StepId } from './new-brand-form.ts';
import { AccentTiles } from './new-brand-swatches.tsx';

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
      <AccentTiles pick={form.accentPick} onPick={form.pickAccent} error={errors.accent} />
      {form.accentPick === 'custom' ? (
        <ColorField
          label="Custom accent"
          value={form.accent}
          fallback="#0f766e"
          empty="#RRGGBB"
          onChange={form.setAccent}
        />
      ) : null}
      <SectionHead
        icon={Paintbrush}
        title="Pass colours"
        toggle={{
          checked: form.colorsOn,
          onChange: form.toggleColors,
          label: 'Set pass colours',
        }}
      >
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
      </SectionHead>
    </>
  );
}

const Identity = ENTITY.identity.icon;
const APPLE_CHOICES = [
  { value: 'now', label: 'Create now', icon: Identity, line: 'Apple starts setting it up.' },
  { value: 'later', label: 'Not now', icon: Hourglass, line: 'No Apple ID yet.' },
] as const;

export function StepIdentity({ form }: { form: NewBrandForm }) {
  return (
    <>
      <FormField
        label={
          <>
            Pass type ID
            <InfoTip label="About the pass type ID">
              Apple's ID for passes from this brand. It follows the brand name.
            </InfoTip>
          </>
        }
      >
        {(p) => <Input {...p} readOnly value={form.handle ?? ''} className="font-mono" />}
      </FormField>
      <ChoiceGroup
        idPrefix="brand-apple"
        label="Apple ID"
        sections={[{ options: APPLE_CHOICES }]}
        value={form.apple ? 'now' : 'later'}
        onChange={(v) => form.setApple(v === 'now')}
      />
    </>
  );
}

export function brandConsequences(form: NewBrandForm): ReviewConsequence[] {
  return [
    { icon: Palette, text: 'Passes using this brand take its look.' },
    ...(form.apple ? [{ icon: Identity, text: 'Its Apple ID starts setting up.' }] : []),
  ];
}

export function BrandReview({
  form,
  onEdit,
}: {
  form: NewBrandForm;
  onEdit: (step: StepId) => void;
}) {
  const set = PASS_COLORS.filter(([k]) => form.colorsOn && form.colors[k]).map(
    ([k, l]) => `${l} ${form.colors[k]}`,
  );
  const swatch = (hex: string) => (
    <span
      aria-hidden
      style={{ backgroundColor: hex }}
      className="inline-block size-5 rounded-full border border-border-strong"
    />
  );
  return (
    <WizardReview<StepId>
      onEdit={onEdit}
      consequences={brandConsequences(form)}
      sections={[
        {
          id: 'look',
          title: 'Look',
          rows: [
            { icon: Tag, title: form.name.trim() },
            form.accent
              ? { avatar: swatch(form.accent), title: form.accent, line: 'Accent', mono: true }
              : { icon: Palette, title: 'Default accent' },
            {
              icon: Paintbrush,
              title: set.length ? set.join(', ') : 'Template colours',
              line: 'Pass colours',
            },
          ],
        },
        {
          id: 'identity',
          title: 'IDs',
          rows: [
            { icon: Tag, title: form.handle ?? '', line: 'Pass type ID', mono: true },
            { icon: Identity, title: form.apple ? 'Create now' : 'Not now', line: 'Apple ID' },
          ],
        },
      ]}
    />
  );
}
