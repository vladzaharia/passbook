import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';

/** The pricing-row icon for a feature key. A key not listed falls back to its area's icon. */
export const KEY_ICON: Partial<Record<EntitlementKey, string>> = {
  api: 'full-api',
  'api.rateTier': 'api-requests-per-minute-per-key',
  'api.orgRate': 'api-requests-per-minute-whole-organization',
  'api.keys': 'api-keys',
  'api.ipAllow': 'restrict-a-key-to-ip-addresses',
  webhooks: 'receive-events-from-any-tool-webhook',
  'webhooks.endpoints': 'webhook-endpoints',
  connections: 'connections',
  'wallet.google': 'google-wallet',
  'wallet.samsung': 'samsung-wallet',
  print: 'paper-tickets-and-print-sheets',
  'passes.rolling': 'live-code-door',
  'ai.credits': 'ask-buddy',
  nfc: 'nfc-tags-cards-fobs-stickers-wristbands',
  'nfc.lending': 'lent-tags-with-a-return-time',
  'nfc.wallet': 'tap-with-the-phone-s-wallet',
  'scanning.devices': 'scanners',
  'scanning.staff': 'door-staff-with-pins',
  'scanning.zones': 'zones-and-gates',
  'scanning.desk': 'desk-console',
  'scanning.rules': 'entry-rules-capacity-and-auto-tap-out',
  'scanning.approvals': 'manager-approval-and-overrides',
  'scanning.display': 'customer-facing-screen',
  'scanning.displayCustom': 'design-what-staff-see-for-each-pass',
  'scanning.selfCheckIn': 'self-check-in-kiosk',
  'scanning.kioskWalkIn': 'kiosk-walk-ins-and-waivers',
  'scans.retentionDays': 'scan-history-kept',
  'passes.live': 'live-passes',
  'passes.test': 'test-passes',
  'passes.issuedPerMonth': 'passes-issued-a-month',
  'passes.locations': 'locations-with-their-own-staff-and-counts',
  'passes.beacons': 'beacons',
  templates: 'templates',
  'templates.uploads': 'upload-your-own-template-files',
  bundles: 'bundles-for-groups-and-families',
  'join.perDay': 'join-links-and-qr-sign-up-per-day',
  'messages.perDay': 'broadcasts-per-day',
  'messages.scheduled': 'scheduled-broadcasts',
  'messages.rules': 'automatic-reminders-active-rules',
  'passes.changesPerDay': 'bulk-changes-per-day',
  'email.perMonth': 'emails-a-month',
  members: 'team-members',
  'members.developers': 'developer-seats',
  'roles.advanced': 'author-reviewer-publisher-and-integration-roles',
  'members.sync': 'author-reviewer-publisher-and-integration-roles',
  'audit.retentionDays': 'audit-log',
  'audit.export': 'export-the-audit-log',
  'reports.full': 'activity-reports',
  'brand.mark': 'your-logo-colours-and-support-details',
  domains: 'your-own-web-address-for-pass-pages',
  'identity.own': 'bring-your-own-pass-type-id',
  'identity.managed': 'managed-pass-type-id-in-your-name',
};

/** FEATURE_GROUPS title to its area icon. A group not listed shows its rows without an icon. */
export const GROUP_AREA: Record<string, string> = {
  API: 'area-dev',
  Integrations: 'area-data',
  'Wallets and delivery': 'area-wallets',
  Scanning: 'area-door',
  'Passes and people': 'area-use',
  Data: 'area-data',
  'Brand and identity': 'area-brand',
  'Ask Buddy': 'area-templates',
};

/** The row icon for a key in a group; undefined for an unknown key in an unknown group, never a throw. */
export function rowIconFor(key: string, group?: string): string | undefined {
  return (
    (KEY_ICON as Record<string, string | undefined>)[key] ?? (group ? GROUP_AREA[group] : undefined)
  );
}
