import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type AssuranceLevel,
  AssuranceLevelSchema,
  DEFAULT_MINIMUMS,
  needsStepUp,
  OVERRIDE_BUDGET,
} from '@/shared/contracts/assurance.ts';
import { useSaveSettings, useSettings } from '@/web/admin/settings/queries.ts';
import { ApiError } from '@/web/lib/errors.ts';
import { handleStaleSave } from '@/web/lib/stale-save.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { useServerFields } from '@/web/ui/form.tsx';
import type { SaveResult } from '@/web/ui/save-bar.tsx';
import { useSavedToast } from '@/web/ui/save-bar-group.tsx';
import { toast } from '@/web/ui/toaster.tsx';
import { badgePolicyKey } from '../badges/badge-level-column.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

export interface BadgeDraft {
  'scan.badges.enabled': boolean;
  'scan.levels.signIn': AssuranceLevel;
  'scan.levels.approve': AssuranceLevel;
  'scan.levels.access': 'low' | 'medium';
  'scan.overrideFactor': 'any' | 'dynamic';
  'scan.overrideBudgetPerHour': number;
}
export type BadgeKey = keyof BadgeDraft;

const DEFAULTS: BadgeDraft = {
  'scan.badges.enabled': false,
  'scan.levels.signIn': DEFAULT_MINIMUMS.signIn,
  'scan.levels.approve': DEFAULT_MINIMUMS.approve,
  'scan.levels.access': 'low',
  'scan.overrideFactor': 'any',
  'scan.overrideBudgetPerHour': OVERRIDE_BUDGET.default,
};
const KEYS = Object.keys(DEFAULTS) as BadgeKey[];

type Items = { items: readonly { key: string; value: unknown }[] };

const level = (v: unknown, fallback: AssuranceLevel) => {
  const parsed = AssuranceLevelSchema.safeParse(v);
  return parsed.success ? parsed.data : fallback;
};

/** The six badge policy keys as the server reports them (stored or default). */
export function readBadgeDraft({ items }: Items): BadgeDraft {
  const v = new Map(items.map((item) => [item.key, item.value]));
  const budget = v.get('scan.overrideBudgetPerHour');
  return {
    'scan.badges.enabled': v.get('scan.badges.enabled') === true,
    'scan.levels.signIn': level(v.get('scan.levels.signIn'), DEFAULTS['scan.levels.signIn']),
    'scan.levels.approve': level(v.get('scan.levels.approve'), DEFAULTS['scan.levels.approve']),
    'scan.levels.access': v.get('scan.levels.access') === 'medium' ? 'medium' : 'low',
    'scan.overrideFactor': v.get('scan.overrideFactor') === 'dynamic' ? 'dynamic' : 'any',
    'scan.overrideBudgetPerHour':
      typeof budget === 'number' ? budget : DEFAULTS['scan.overrideBudgetPerHour'],
  };
}

/** `top` is Polaris ID, which scanners never take: sign-in and approval cannot require it. */
export const topRefused = (draft: BadgeDraft) =>
  draft['scan.levels.signIn'] === 'top' || draft['scan.levels.approve'] === 'top';

/** The level fields the server refused as Polaris ID (SCAN_LEVEL_TOP_REFUSED), by key. */
export function topRefusedFields(cause: unknown): Record<string, string> | undefined {
  if (!(cause instanceof ApiError)) return undefined;
  const found = cause.issues.filter(
    (i) => i.code === 'SCAN_LEVEL_TOP_REFUSED' && i.path.startsWith('scan.levels.'),
  );
  return found.length ? Object.fromEntries(found.map((i) => [i.path, i.message])) : undefined;
}

/** Draft, diff and save for the badge policy, with the Polaris ID step-up a weakening save needs. */
export function useBadgeSettings(orgId: string) {
  const scope = `org:${orgId}`;
  const settings = useSettings(scope);
  const save = useSaveSettings(scope);
  const client = useQueryClient();
  const saved = useSavedToast();
  const [edits, setEdits] = useState<Partial<BadgeDraft>>({});
  const refused = useServerFields();
  const stored = settings.data ? readBadgeDraft(settings.data) : undefined;
  const draft = stored ? { ...stored, ...edits } : undefined;
  const changed = stored && draft ? KEYS.filter((key) => draft[key] !== stored[key]) : [];
  const stepUp = Boolean(
    stored && draft && changed.some((key) => needsStepUp(key, stored[key], draft[key])),
  );

  const edit = <K extends BadgeKey>(key: K, value: BadgeDraft[K]) => {
    refused.clear(key);
    setEdits((prev) => ({ ...prev, [key]: value }));
  };

  async function submit(): Promise<SaveResult> {
    if (!draft || changed.length === 0) return 'saved';
    if (topRefused(draft)) return 'refused';
    const values = Object.fromEntries(changed.map((key) => [key, draft[key]]));
    refused.clear();
    try {
      await save.mutateAsync(values);
      setEdits({});
      void client.invalidateQueries({ queryKey: badgePolicyKey(orgId) });
      void settings.refetch();
      saved(C.saved);
      return 'saved';
    } catch (cause) {
      if (isStepUp(cause)) {
        requestStepUp({
          label: C.stepUpLabel,
          retry: { label: C.save, run: () => submit() },
        });
        return 'failed';
      }
      const top = topRefusedFields(cause);
      if (top) {
        refused.set(top);
        return 'refused';
      }
      if (!handleStaleSave(cause, () => settings.refetch())) toast.error(cause, C.saveFailed);
      return 'failed';
    }
  }

  return {
    settings,
    stored,
    draft,
    changed,
    stepUp,
    saving: save.isPending,
    edit,
    refusedFields: refused.fields,
    discard: () => {
      refused.clear();
      setEdits({});
    },
    submit,
  };
}
