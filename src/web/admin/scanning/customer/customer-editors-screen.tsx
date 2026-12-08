import { useEffect, useState } from 'react';
import { SCREEN_SCENES, type ScreenScenes } from '@/shared/contracts/scan-settings-spec.ts';
import {
  BRIGHTNESS_DEFAULTS,
  type BrightnessSettings,
  type BrightnessSettingsRead,
} from '@/shared/contracts/screen-brightness.ts';
import { CUSTOMER_SCREEN_NAMES as N } from '@/shared/copy/scan-customer.ts';
import { SegmentedControl } from '@/web/ui/segmented-control.tsx';
import { type BrightnessDraft, BrightnessEditor } from '@/web/ui/settings/brightness-editor.tsx';
import { brightnessProblem } from '@/web/ui/settings/brightness-problem.ts';
import { Switch } from '@/web/ui/switch.tsx';
import type { EditorProps } from './customer-editors.tsx';
import { asRecord } from './draft.ts';

/** Sound and Buddy: one switch each; the group header carries the name and the source chip. */
export function SwitchField({ value, onChange, label }: EditorProps & { label: string }) {
  return <Switch aria-label={label} checked={value === true} onCheckedChange={onChange} />;
}

const SCENE_LABEL: Record<ScreenScenes, string> = {
  off: N.scenesOff,
  idle: N.scenesIdle,
  lively: N.scenesLively,
};
const SCENE_OPTIONS = SCREEN_SCENES.map((value) => ({ value, label: SCENE_LABEL[value] }));

export function ScenesField({ value, onChange }: EditorProps) {
  const current = SCREEN_SCENES.find((s) => s === value) ?? 'off';
  return (
    <SegmentedControl
      label={N.scenes}
      options={SCENE_OPTIONS}
      value={current}
      onValueChange={onChange}
    />
  );
}

const draftOf = (value: unknown): BrightnessDraft => {
  const b = asRecord(value) as BrightnessSettingsRead;
  return {
    mode: b.mode ?? BRIGHTNESS_DEFAULTS.mode,
    ready: b.ready ?? BRIGHTNESS_DEFAULTS.ready,
    idle: b.idle ?? BRIGHTNESS_DEFAULTS.idle,
    fixed: b.fixed ?? BRIGHTNESS_DEFAULTS.fixed,
    idleAfterMin: b.idleAfterMin ?? BRIGHTNESS_DEFAULTS.idleAfterMin,
    sleep: (b.sleep ?? []).map((w) => ({ ...w, days: [...w.days] })),
  };
};

const settingsOf = (b: BrightnessDraft): BrightnessSettings => ({
  mode: b.mode,
  ready: b.ready ?? BRIGHTNESS_DEFAULTS.ready,
  idle: b.idle ?? BRIGHTNESS_DEFAULTS.idle,
  fixed: b.fixed ?? BRIGHTNESS_DEFAULTS.fixed,
  idleAfterMin: b.idleAfterMin ?? BRIGHTNESS_DEFAULTS.idleAfterMin,
  sleep: b.sleep,
});

/**
 * The brightness object, replaced whole. An edit that does not pass stays in the editor with its
 * message and is not handed to the sheet, so a save never carries it.
 */
export function BrightnessField({
  value,
  onChange,
  timeZone,
  onInvalid,
}: EditorProps & { timeZone: string; onInvalid?: (invalid: boolean) => void }) {
  const [local, setLocal] = useState<BrightnessDraft | null>(null);
  const key = JSON.stringify(value ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new value from the sheet replaces the edit
  useEffect(() => setLocal(null), [key]);
  const shown = local ?? draftOf(value);
  const error = local ? brightnessProblem(local) : undefined;
  const bad = error !== undefined;
  // The sheet disables Save while an edit here does not pass; leaving the editor clears it.
  useEffect(() => {
    onInvalid?.(bad);
    return () => onInvalid?.(false);
  }, [bad, onInvalid]);
  return (
    <BrightnessEditor
      value={shown}
      error={error}
      timeZone={timeZone}
      onChange={(next) => {
        setLocal(next);
        if (!brightnessProblem(next)) onChange(settingsOf(next));
      }}
    />
  );
}

interface ScreenFieldsProps {
  field: string;
  value: unknown;
  /** Whether the screen shows Buddy, which the Buddy switch reads. */
  buddy: boolean;
  onChange: (value: unknown) => void;
  timeZone: string;
  onInvalid: (invalid: boolean) => void;
}

/** The Screen group's rows (Sound, Buddy, Scenes, Brightness); null for any other key. */
export function ScreenFields({
  field,
  value,
  buddy,
  onChange,
  timeZone,
  onInvalid,
}: ScreenFieldsProps) {
  if (field === 'sound') return <SwitchField value={value} onChange={onChange} label={N.sound} />;
  if (field === 'buddy') return <SwitchField value={buddy} onChange={onChange} label={N.buddy} />;
  if (field === 'scenes') return <ScenesField value={value} onChange={onChange} />;
  if (field === 'brightness') {
    return (
      <BrightnessField
        value={value}
        onChange={onChange}
        timeZone={timeZone}
        onInvalid={onInvalid}
      />
    );
  }
  return null;
}
