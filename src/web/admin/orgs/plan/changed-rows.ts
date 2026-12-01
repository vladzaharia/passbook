import type { Channel } from '@/shared/contracts/channels.ts';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import type { PassSetup } from '@/shared/contracts/pass-setup.ts';
import { FEATURE_GROUPS } from '@/web/admin/orgs/features/values.ts';

/** What differs from the plan for one org. The reserved kinds wait for their packages. */
export type ChangedRow =
  | {
      kind: 'override';
      key: EntitlementKey;
      planValue: EntitlementValue;
      value: EntitlementValue;
      note: string | null;
      expiresAt: number | null;
      expired: boolean;
    }
  | { kind: 'hold'; channel: Channel; reason: string | null; at: number | null }
  | {
      kind: ReservedKind;
      id: string;
      label: string;
      detail: string;
      key?: EntitlementKey;
      planValue?: EntitlementValue;
      value?: EntitlementValue;
    };

export type ReservedKind = 'addon' | 'pack' | 'doorday' | 'overlay' | 'notice';

/** What a source pill says; a kind this build does not know reads "Changed", never its raw string. */
export const KIND_LABEL: Record<ReservedKind | 'override' | 'hold', string> = {
  override: 'Override',
  hold: 'Held',
  addon: 'Add-on',
  pack: 'Pack',
  doorday: 'Door day',
  overlay: 'Overlay',
  notice: 'Notice',
};

export const kindLabel = (kind: string): string =>
  (KIND_LABEL as Record<string, string | undefined>)[kind] ?? 'Changed';

const ORDER = FEATURE_GROUPS.flatMap((g) => g.keys);
const rank = (key: EntitlementKey) => {
  const at = ORDER.indexOf(key);
  return at === -1 ? ORDER.length : at;
};

/** Expired overrides first, then the rest in the list's order, then wallet holds. Plan values stay out. */
export function changedRows(
  entitlements: OrgEntitlementsDto | undefined,
  passSetup: PassSetup | undefined,
  now: number = Date.now(),
): ChangedRow[] {
  const overrides: ChangedRow[] = (entitlements?.items ?? [])
    .filter((i) => i.source === 'override')
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map((i) => ({
      kind: 'override',
      key: i.key,
      planValue: i.presetValue,
      value: i.value,
      note: i.note,
      expiresAt: i.expiresAt,
      expired: i.expiresAt !== null && i.expiresAt <= now,
    }));
  const holds: ChangedRow[] = passSetup
    ? (Object.entries(passSetup.channels) as [Channel, PassSetup['channels'][Channel]][]).flatMap(
        ([channel, row]) =>
          row.account?.state === 'held'
            ? [
                {
                  kind: 'hold' as const,
                  channel,
                  reason: row.account.hold?.reason ?? null,
                  at: row.account.hold?.at ?? null,
                },
              ]
            : [],
      )
    : [];
  const expiredFirst = (a: ChangedRow, b: ChangedRow) =>
    Number(b.kind === 'override' && b.expired) - Number(a.kind === 'override' && a.expired);
  return [...overrides.sort(expiredFirst), ...holds];
}
