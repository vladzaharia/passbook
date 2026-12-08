import {
  type GroupSpec,
  SECURITY_RULES,
  type SettingsViewRead,
} from '../../../shared/contracts/scan-settings-view.ts';
import { SETTINGS_COPY } from './copy.ts';
import type { EffectiveLine, GroupExtras, GroupView, SettingsView } from './types.ts';

const known = (rule: string): boolean => (SECURITY_RULES as readonly string[]).includes(rule);

/**
 * The view carries no security rule and no "a preset may fill this": both come from the group
 * specs. This is the only place they join the view, so the kit's types stay C1's own.
 *
 * A security group whose rule this build cannot read, or whose value fails the spec's schema, is
 * merged as DENY by the server (scan-settings-spec.ts); it is shown that way here too, with an
 * "Effective: none" line when the server sent none. The kit never merges.
 */
export function withGroupSpecs(
  view: SettingsViewRead,
  specs: readonly GroupSpec[],
  /** Names for a deny line's label, by group key. */
  titles: Readonly<Record<string, string>> = {},
): SettingsView {
  const byKey = new Map(specs.map((spec) => [spec.key, spec]));
  return {
    ...view,
    groups: view.groups.map((group): GroupView => {
      const spec = byKey.get(group.key);
      if (!spec) return group;
      if (!spec.security) return { ...group, presetable: spec.presetable };
      const readable = known(spec.security) && spec.schema.safeParse(group.value).success;
      const extras: GroupExtras = {
        security: known(spec.security) ? spec.security : 'unknown',
        presetable: false,
      };
      if (readable || group.effective?.length) return { ...group, ...extras };
      const deny: EffectiveLine = {
        label: titles[group.key] ?? group.key,
        value: SETTINGS_COPY.none,
        sources: [group.source === 'unknown' ? 'default' : group.source],
        rule: 'deny',
      };
      return { ...group, ...extras, effective: [deny] };
    }),
  };
}
