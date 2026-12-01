import { entitlementDef } from '@/shared/contracts/entitlements.ts';
import {
  type InclusionItem,
  isChanged,
  isIncluded,
  isKnownKey,
  isOffValue,
  labelOf,
  valueText,
} from '@/web/billing/inclusions/item.ts';
import { formatCount } from '@/web/lib/format.ts';

/** The keys that speak for an area, in order, and the noun a limit's number takes. */
const LEADS: Record<string, readonly (readonly [key: string, noun?: string])[]> = {
  API: [['api.keys', 'API keys'], ['api.rateTier'], ['api.orgRate']],
  Integrations: [
    ['connections', 'connections'],
    ['webhooks'],
    ['webhooks.endpoints', 'webhook endpoints'],
  ],
  'Wallets and delivery': [['nfc']],
  Scanning: [
    ['scanning.devices', 'scanners'],
    ['scanning.staff', 'staff accounts'],
    ['scans.retentionDays', 'scan history'],
  ],
  'Passes and people': [
    ['email.perDay', 'emails a day'],
    ['templates', 'templates'],
    ['messages.perDay', 'broadcasts a day'],
  ],
  Data: [['audit.retentionDays', 'audit log'], ['audit.export'], ['reports.full']],
  'Brand and identity': [['brand.mark'], ['domains', 'custom domains']],
  'Pass assistant': [['ai.credits', 'assistant credits']],
};

const CHANNELS = [
  ['wallet.google', 'Google'],
  ['wallet.samsung', 'Samsung'],
  ['print', 'paper'],
] as const;

const span = (days: number): string => {
  if (days >= 365 && days % 365 === 0) return `${days / 365} year${days === 365 ? '' : 's'}`;
  if (days >= 30) {
    const months = Math.round(days / 30.4);
    return `${months} month${months === 1 ? '' : 's'}`;
  }
  return `${days} day${days === 1 ? '' : 's'}`;
};

/** One lead key in its short form; undefined when it is off. */
function short(item: InclusionItem, noun?: string): string | undefined {
  if (isOffValue(item.key, item.value)) return undefined;
  const text = valueText(item.key, item.value);
  if (!isKnownKey(item.key)) return labelOf(item.key);
  const def = entitlementDef(item.key);
  if (def.kind !== 'limit') return def.kind === 'flag' ? labelOf(item.key) : text;
  const name = noun ?? labelOf(item.key);
  if (item.value === null) return `Unlimited ${name}`;
  const n = Number(item.value);
  return item.key.endsWith('Days') ? `${span(n)} ${name}` : `${formatCount(n)} ${name}`;
}

export interface AreaSummary {
  /** Features changed from the plan and still in force. */
  changed: number;
  /** The lead values, joined; "Off" when none is on. */
  headline: string;
  /** "K changed · headline", or the headline alone when nothing changed. */
  text: string;
  /** Features on, and all features in the area ("N of M"). */
  on: number;
  total: number;
  /** One per feature, in order; true when on. */
  dots: boolean[];
}

/** The collapsed line for one area, from its rows' effective values. Pure; unknown areas and keys are fine. */
export function areaSummary(title: string, items: readonly InclusionItem[]): AreaSummary {
  const byKey = new Map(items.map((i) => [i.key as string, i]));
  const dots = items.map((i) => isIncluded(i));
  const changed = items.filter((i) => isChanged(i)).length;
  const leads = LEADS[title] ?? items.map((i) => [i.key] as const);
  const parts: string[] = [];
  if (title === 'Wallets and delivery') {
    const on = CHANNELS.filter(([key]) => {
      const i = byKey.get(key);
      return i && !isOffValue(i.key, i.value);
    }).map(([, name]) => name);
    if (on.length > 0) parts.push(on.join(', '));
  }
  for (const [key, noun] of leads) {
    const i = byKey.get(key);
    const text = i ? short(i, noun) : undefined;
    if (text) parts.push(text);
  }
  const headline = parts.slice(0, title === 'Wallets and delivery' ? 2 : 3).join(' · ') || 'Off';
  return {
    changed,
    headline,
    text: changed > 0 ? `${changed} changed · ${headline}` : headline,
    on: dots.filter(Boolean).length,
    total: items.length,
    dots,
  };
}
