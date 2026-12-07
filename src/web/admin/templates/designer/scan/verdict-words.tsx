import { type ReactNode, useId } from 'react';
import type { ScanDisplayDoc } from '@/passkit/template/scan-display/schema.ts';
import { VERDICT_GLYPHS_GO } from '@/shared/contracts/scan-customer.ts';
import { verdictLineIssue, verdictWordIssue } from '@/shared/verdict-words.ts';
import { FormField, Input, Select } from '../../../../ui/index.ts';
import type { Editor } from '../shared/outline/outline-ui.tsx';
import { VERDICT_WORDS_COPY as COPY } from './verdict-words-copy.ts';

export const VERDICT_SLOTS = ['in', 'out', 'value'] as const;
export type VerdictSlotName = (typeof VERDICT_SLOTS)[number];
type Verdict = NonNullable<NonNullable<ScanDisplayDoc['customer']>['verdict']>;
type Slot = NonNullable<Verdict[VerdictSlotName]>;
type Glyph = (typeof VERDICT_GLYPHS_GO)[number];

const DEFAULT = '__default';
const ORG = '__org';
const GLYPH_OPTIONS = [
  { value: DEFAULT, label: COPY.defaultIcon },
  ...VERDICT_GLYPHS_GO.map((glyph) => ({ value: glyph, label: COPY.glyphs[glyph] })),
];

/** Writes one slot of `display.customer.verdict`; an empty slot, verdict or customer drops its key. */
export function withVerdictSlot(
  display: ScanDisplayDoc,
  name: VerdictSlotName,
  patch: { word?: string; sub?: string; icon?: Glyph | null },
): ScanDisplayDoc {
  const { verdict: oldVerdict, ...rest } = display.customer ?? {};
  const old = oldVerdict?.[name];
  const slot: Slot = { ...old };
  if (patch.word !== undefined) slot.word = patch.word?.trim() ? patch.word : undefined;
  if (patch.sub !== undefined)
    slot.sub = patch.sub?.trim() ? { kind: 'text', text: patch.sub } : undefined;
  if (patch.icon !== undefined) slot.icon = patch.icon ?? undefined;
  const clean = Object.fromEntries(Object.entries(slot).filter(([, v]) => v !== undefined)) as Slot;
  const verdict: Verdict = { ...oldVerdict, [name]: Object.keys(clean).length ? clean : undefined };
  const kept = Object.fromEntries(Object.entries(verdict).filter(([, v]) => v !== undefined));
  const customer = {
    ...rest,
    ...(Object.keys(kept).length ? { verdict: kept as Verdict } : {}),
  };
  const { customer: _drop, ...others } = display;
  return Object.keys(customer).length ? { ...others, customer } : others;
}

function SlotFields({ editor: e, name }: { editor: Editor; name: VerdictSlotName }) {
  const id = useId();
  const slot = e.display.customer?.verdict?.[name];
  const word = slot?.word ?? '';
  const sub = slot?.sub?.kind === 'text' ? (slot.sub.text ?? '') : '';
  const icon = typeof slot?.icon === 'string' ? slot.icon : slot?.icon ? ORG : DEFAULT;
  const wordError = word ? verdictWordIssue(word, name) : null;
  const subError = sub ? verdictLineIssue(sub, name) : null;
  const edit = (patch: Parameters<typeof withVerdictSlot>[2], key: string) =>
    e.onChange(withVerdictSlot(e.display, name, patch), `scan:verdict:${name}:${key}`);
  return (
    <fieldset className="grid gap-3 border-0 p-0" aria-labelledby={id}>
      <legend id={id} className="mb-3 text-sm font-medium text-fg-strong">
        {COPY.slots[name]}
      </legend>
      <FormField label={COPY.word} error={wordError ?? undefined}>
        {(control) => (
          <Input
            {...control}
            value={word}
            onChange={(event) => edit({ word: event.target.value }, 'word')}
          />
        )}
      </FormField>
      <FormField label={COPY.sub} error={subError ?? undefined}>
        {(control) => (
          <Input
            {...control}
            value={sub}
            onChange={(event) => edit({ sub: event.target.value }, 'sub')}
          />
        )}
      </FormField>
      <FormField label={COPY.icon}>
        {(control) => (
          <Select
            id={control.id}
            aria-describedby={control['aria-describedby']}
            options={
              icon === ORG ? [...GLYPH_OPTIONS, { value: ORG, label: COPY.orgIcon }] : GLYPH_OPTIONS
            }
            value={icon}
            onValueChange={(next) =>
              next === ORG
                ? undefined
                : edit({ icon: next === DEFAULT ? null : (next as Glyph) }, 'icon')
            }
          />
        )}
      </FormField>
    </fieldset>
  );
}

export function VerdictWords({ editor }: { editor: Editor }): ReactNode {
  return (
    <div className="grid gap-4">
      {VERDICT_SLOTS.map((name) => (
        <SlotFields key={name} editor={editor} name={name} />
      ))}
    </div>
  );
}
