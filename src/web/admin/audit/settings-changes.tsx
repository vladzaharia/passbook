import { ArrowRight } from 'lucide-react';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
} from '@/shared/contracts/entitlements.ts';
import { featureLabel, isOptionKey } from '@/shared/entitlement-options.ts';
import { changedOptions, rawChange } from '@/shared/entitlement-options-display.ts';
import { formatValue } from '../orgs/features/values.ts';
import { ORG_FIELDS } from '../settings/fields-org.ts';
import { PLATFORM_FIELDS } from '../settings/fields-platform.ts';
import { redact } from './redact.ts';

const LABEL = new Map<string, string>(
  [...PLATFORM_FIELDS, ...ORG_FIELDS].map((f) => [f.key, f.label]),
);

export interface Change {
  key: string;
  label: string;
  from: string;
  to: string;
}

const show = (v: unknown): string => {
  if (v === null || v === undefined) return 'Default';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'string') return v === '' ? 'Empty' : v;
  return String(v);
};

/** `{ changes: { key: { from, to } } }` of a settings entry, redacted; undefined for any other detail. */
export function settingChanges(detail: unknown): Change[] | undefined {
  if (typeof detail !== 'object' || detail === null) return undefined;
  const changes = (redact(detail) as { changes?: unknown }).changes;
  if (typeof changes !== 'object' || changes === null) return undefined;
  // The platform log keeps `{ key: { from, to } }`; an organization's reads `[{ label: key, from, to }]`.
  const pairs: [string, unknown][] = Array.isArray(changes)
    ? changes.flatMap((c: { label?: unknown; from?: unknown; to?: unknown }) =>
        typeof c?.label === 'string'
          ? [[c.label, { from: c.from, to: c.to }] as [string, unknown]]
          : [],
      )
    : Object.entries(changes);
  const list = pairs.flatMap(([key, v]) => {
    const pair =
      typeof v === 'object' && v !== null ? (v as { from?: unknown; to?: unknown }) : null;
    // A feature (org.entitlements_update) reads in its own words: On, a level's name, No limit.
    const feature = LABEL.has(key) ? undefined : ENTITLEMENT_KEYS.find((k) => k === key);
    const text = (x: unknown) => (feature ? formatValue(feature, x as EntitlementValue) : show(x));
    // A split feature (NFC, connectors) reads one line per option that changed, else as a whole.
    const options =
      feature && pair
        ? changedOptions(feature, pair.from as EntitlementValue, pair.to as EntitlementValue)
        : [];
    if (options.length > 0)
      return options.map((o) => ({
        key: o.line.id,
        label: o.line.label,
        from: o.from,
        to: o.to,
      }));
    // No line moved: the raw entries both sides, nothing when the values mean the same.
    const raw =
      feature && pair && isOptionKey(feature)
        ? rawChange(feature, pair.from as EntitlementValue, pair.to as EntitlementValue)
        : undefined;
    if (feature && pair && isOptionKey(feature) && !raw) return [];
    return [
      {
        key,
        label: feature ? featureLabel(feature as EntitlementKey) : (LABEL.get(key) ?? key),
        from: raw ? raw.from : pair ? text(pair.from) : text(v),
        to: raw ? raw.to : pair ? text(pair.to) : text(v),
      },
    ];
  });
  return list.length > 0 ? list : undefined;
}

/** What changed: the setting, its old value, then its new one. */
export function ChangesList({ changes }: { changes: readonly Change[] }) {
  return (
    <ul aria-label="What changed" className="flex flex-col divide-y divide-border text-sm">
      {changes.map((c) => (
        <li key={c.key} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
          <span className="font-medium text-fg-strong">{c.label}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted">
            <span className="break-all line-through decoration-fg-subtle">{c.from}</span>
            <ArrowRight aria-hidden className="size-3.5 shrink-0" />
            <span className="break-all text-fg-strong">{c.to}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
