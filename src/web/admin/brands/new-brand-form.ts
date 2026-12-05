import { useState } from 'react';
import type { z } from 'zod';
import type { CreateBrandSchema } from '@/shared/contracts/brands.ts';
import { handleBase, MANAGED_PREFIX } from '@/shared/identity-handle.ts';
import { HEX } from '../orgs/branding.ts';
import { type AccentPick, pickOf } from './new-brand-swatches.tsx';

export const STEPS = [
  { id: 'look', title: 'Look', heading: 'Name the brand' },
  { id: 'identity', title: 'IDs', heading: 'Choose its IDs' },
  { id: 'review', title: 'Review', heading: 'Check and create' },
] as const;
export type StepId = (typeof STEPS)[number]['id'];

export const HINTS: Partial<Record<StepId, string>> = { look: 'Name the brand.' };
export const FIELD_STEP: Record<string, StepId> = {
  name: 'look',
  branding: 'look',
  apple: 'identity',
};

const COLORS = ['background', 'foreground', 'label'] as const;
type ColorKey = (typeof COLORS)[number];

export function useNewBrandForm() {
  const [name, setName] = useState('');
  const [accent, setAccent] = useState('');
  const [colors, setColors] = useState<Record<ColorKey, string>>({
    background: '',
    foreground: '',
    label: '',
  });
  const [accentCustom, setAccentCustom] = useState(false);
  const [colorsOn, setColorsOn] = useState(false);
  const [apple, setApple] = useState(true);
  const pickAccent = (next: AccentPick) => {
    setAccentCustom(next === 'custom');
    if (next === 'default') setAccent('');
    else if (next !== 'custom') setAccent(next);
    else if (pickOf(accent, false) !== 'custom') setAccent('');
  };
  /** Turning colours off keeps what was typed, so turning them on again restores it. */
  const toggleColors = (on: boolean) => setColorsOn(on);
  const setColor = (key: ColorKey, value: string) => setColors((c) => ({ ...c, [key]: value }));
  const anyColor = colorsOn && COLORS.some((k) => colors[k] !== '');
  const colorErrors: Partial<Record<ColorKey, string>> = {};
  for (const k of colorsOn ? COLORS : []) {
    if (colors[k] !== '' && !HEX.test(colors[k])) colorErrors[k] = 'Use a hex colour.';
    else if (anyColor && colors[k] === '') colorErrors[k] = 'Set all three.';
  }
  const accentError =
    accent !== '' && !HEX.test(accent)
      ? 'Use a hex colour.'
      : accentCustom && accent === ''
        ? 'Pick a colour.'
        : undefined;
  const errors = {
    look: {
      ...(name.trim() ? {} : { name: 'Name the brand.' }),
      ...(accentError ? { accent: accentError } : {}),
      ...colorErrors,
    },
  };
  const body = (): z.input<typeof CreateBrandSchema> => ({
    name: name.trim(),
    ...(accent || anyColor
      ? {
          branding: {
            ...(accent ? { accent } : {}),
            ...(anyColor
              ? {
                  passColors: {
                    background: colors.background,
                    foreground: colors.foreground,
                    label: colors.label,
                  },
                }
              : {}),
          },
        }
      : {}),
  });
  return {
    name,
    setName,
    accent,
    setAccent,
    accentPick: pickOf(accent, accentCustom),
    pickAccent,
    colorsOn,
    toggleColors,
    colors,
    setColor,
    apple,
    setApple,
    errors,
    body,
    handle: name.trim() ? `${MANAGED_PREFIX}${handleBase(name)}` : null,
    dirty: name !== '' || accent !== '' || accentCustom || anyColor || !apple,
  };
}
export type NewBrandForm = ReturnType<typeof useNewBrandForm>;
