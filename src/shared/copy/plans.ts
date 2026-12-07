import type { EntitlementKey } from '../contracts/entitlements.ts';
import { optionLines } from '../entitlement-options.ts';
import type { FooterLevel } from '../plan-facts.ts';
import { creditWords, passbookCredit } from './passbook-credit.ts';
import { PRINT_ANY } from './print-stock.ts';

/** The plan picker's words. Facts come from the plan's values (`planFacts`); there is no prose per plan. */
export const PLAN_COPY = {
  title: 'Plan',
  compare: 'Compare',
  compareTitle: 'Compare plans',
  apply: 'Apply plan',
  current: 'Current',
  noLimit: 'No limit',
  none: 'None',
  footer: 'Footer',
  limits: 'Limits',
  usage: 'Usage',
  features: 'Features',
  placesTitle: 'Where PassBook shows',
  placesNote: 'The org picks its footer in Brand, within what its plan allows.',
  insteadOf: (target: string, current: string) => `${target} instead of ${current}`,
  applyTarget: (target: string) => `Apply ${target}`,
  updated: (when: string) => `Updated ${when}`,
} as const;

export const CHANNEL_CHIP = {
  apple: 'Apple',
  google: 'Google',
  samsung: 'Samsung',
  print: PRINT_ANY,
} as const;

/** The footer as a holder sees it, by the smallest level a plan allows. */
const FULL = passbookCredit('full');
const SMALL = passbookCredit('small');
export const FOOTER_SAMPLE: Record<FooterLevel, string> = {
  full: `${FULL ? creditWords(FULL) : ''}, with logo`,
  quiet: `${SMALL?.name ?? ''} logo`,
  none: 'Nothing',
};

/** Where PassBook shows, per footer level (the "info" popover). */
export const PLAN_PLACES: ReadonlyArray<{
  place: string;
  hint?: string;
  by: Record<FooterLevel, string>;
}> = [
  { place: 'Wallet passes', by: { full: 'Never', quiet: 'Never', none: 'Never' } },
  {
    place: 'Pass pages',
    hint: 'Pass, barcode, bundle, join, tag, print',
    by: FOOTER_SAMPLE,
  },
  { place: 'Emails', by: FOOTER_SAMPLE },
  {
    place: 'Email sender',
    by: { full: '{Org} via PassBook', quiet: '{Org} via PassBook', none: '{Org} via PassBook' },
  },
  { place: 'Print sheets', by: FOOTER_SAMPLE },
  { place: 'Scanner screen', by: { full: 'Never', quiet: 'Never', none: 'Never' } },
];

export type CompareKind = 'limit' | 'flag' | 'option' | 'footer';
export interface CompareRow {
  key: EntitlementKey;
  label: string;
  kind: CompareKind;
  /** An option row: the option's line id. */
  option?: string;
}

/** One row per option of a split feature. */
const optionRows = (key: EntitlementKey): CompareRow[] =>
  (optionLines(key) ?? []).map((line) => ({
    key,
    label: line.label,
    kind: 'option',
    option: line.id,
  }));

/** Compare plans: the features that differ between plans and that something enforces, grouped. */
export const COMPARE_ROWS: ReadonlyArray<{ group: string; rows: readonly CompareRow[] }> = [
  {
    group: 'Passes',
    rows: [
      { key: 'passes.live', label: 'Live passes', kind: 'limit' },
      { key: 'passes.test', label: 'Test passes', kind: 'limit' },
      { key: 'passes.locations', label: 'Location alerts', kind: 'flag' },
      { key: 'passes.beacons', label: 'Beacon alerts', kind: 'flag' },
      { key: 'passes.rolling', label: 'LiveCode', kind: 'flag' },
      { key: 'templates', label: 'Templates', kind: 'limit' },
      ...optionRows('templates.stylesBlocked'),
      { key: 'templates.uploads', label: 'Template uploads', kind: 'flag' },
      { key: 'bundles', label: 'Pass bundles', kind: 'flag' },
      { key: 'passes.issuedPerMonth', label: 'Passes issued per month', kind: 'limit' },
    ],
  },
  {
    group: 'Channels',
    rows: [
      { key: 'wallet.google', label: 'Google Wallet', kind: 'flag' },
      { key: 'wallet.samsung', label: 'Samsung Wallet', kind: 'flag' },
      { key: 'print', label: PRINT_ANY, kind: 'flag' },
      ...optionRows('nfc'),
      { key: 'nfc.tags', label: 'NFC tags in use', kind: 'limit' },
      { key: 'nfc.lending', label: 'Tag lending', kind: 'flag' },
      { key: 'nfc.wallet', label: 'NFC in wallet passes', kind: 'flag' },
    ],
  },
  {
    group: 'Door',
    rows: [
      ...optionRows('scanning.rules'),
      { key: 'scanning.devices', label: 'Scanners', kind: 'limit' },
      { key: 'scanning.staff', label: 'Staff accounts', kind: 'limit' },
      { key: 'scanning.zones', label: 'Zones', kind: 'limit' },
      { key: 'scanning.desk', label: 'Operator', kind: 'flag' },
      { key: 'scanning.approvals', label: 'Approvals', kind: 'flag' },
      { key: 'scanning.display', label: 'Marquee', kind: 'flag' },
      { key: 'scanning.displayCustom', label: 'Custom scan screens', kind: 'flag' },
      { key: 'scans.retentionDays', label: 'Scan history (days)', kind: 'limit' },
    ],
  },
  {
    group: 'Sending',
    rows: [
      { key: 'email.perDay', label: 'Emails per day', kind: 'limit' },
      { key: 'email.perMonth', label: 'Emails per month', kind: 'limit' },
      { key: 'messages.perDay', label: 'Broadcasts per day', kind: 'limit' },
      { key: 'messages.scheduled', label: 'Scheduled messages', kind: 'flag' },
      { key: 'messages.rules', label: 'Automatic messages', kind: 'limit' },
      { key: 'passes.changesPerDay', label: 'Change runs per day', kind: 'limit' },
      { key: 'join.perDay', label: 'Join passes per day', kind: 'limit' },
    ],
  },
  {
    group: 'Integrations',
    rows: [
      ...optionRows('api'),
      { key: 'api.keys', label: 'API keys', kind: 'limit' },
      { key: 'api.ipAllow', label: 'IP allow list', kind: 'flag' },
      { key: 'webhooks', label: 'Webhooks', kind: 'flag' },
      { key: 'webhooks.endpoints', label: 'Webhook endpoints', kind: 'limit' },
      { key: 'connections', label: 'Connections', kind: 'limit' },
      ...optionRows('connectors'),
    ],
  },
  {
    group: 'Team',
    rows: [
      { key: 'members', label: 'Members', kind: 'limit' },
      { key: 'members.developers', label: 'Developers', kind: 'limit' },
      { key: 'roles.advanced', label: 'Advanced roles', kind: 'flag' },
      { key: 'members.sync', label: 'Team sync', kind: 'flag' },
    ],
  },
  {
    group: 'Identity',
    rows: [
      { key: 'identity.managed', label: 'Managed Pass Type ID', kind: 'limit' },
      { key: 'identity.own', label: 'Own Pass Type ID', kind: 'flag' },
    ],
  },
  {
    group: 'Data',
    rows: [
      { key: 'audit.retentionDays', label: 'Audit log history (days)', kind: 'limit' },
      { key: 'audit.export', label: 'Audit log export', kind: 'flag' },
      { key: 'reports.full', label: 'Full reports', kind: 'flag' },
    ],
  },
  {
    group: 'Branding',
    rows: [
      { key: 'brand.mark', label: 'PassBook footer', kind: 'footer' },
      { key: 'brand.liveCode', label: 'Branded LiveCode', kind: 'flag' },
    ],
  },
];

/** Keys Compare leaves out, with why. Every registry key is here or in COMPARE_ROWS (a test holds it). */
export const NOT_COMPARED: Partial<Record<EntitlementKey, string>> = {
  'api.rateTier': 'a speed, not a count',
  'api.orgRate': 'a speed, not a count',
  domains: 'not built',
  'scanning.selfCheckIn': 'not built',
  'scanning.kioskWalkIn': 'not built',
  'ai.credits': 'not shown on plans yet',
  'passes.issuePaused': 'set by the overage cap, not a plan feature',
};
