/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, entitlementDef } from '../../shared/contracts/entitlements.ts';

const sources = import.meta.glob<string>(
  [
    '../**/*.ts',
    '../../shared/channels.ts',
    '!../**/*.test.ts',
    '!../**/*-test-*.ts',
    '!../**/*-fixtures.ts',
    '!../**/fixtures/**',
    '!../platform/feature-guard.ts',
  ],
  { eager: true, query: '?raw', import: 'default' },
);

/** `file` carries the key; `callers` are the files that refuse on it (path, token the caller must contain). */
interface Site {
  file: string;
  callers?: readonly (readonly [string, string])[];
}

const VERSION = 'modules/templates/version-features.ts';
const PROMOTE: Site['callers'] = [['modules/templates/releases-create.ts', 'assertLiveFeatures(']];
const LIVE = 'modules/scan/live-features.ts';

/**
 * Keys whose feature has no code path yet, so nothing can refuse on them. Each must stay unmentioned in the
 * Worker: the first source file that names one fails here until its site is listed in SITES.
 */
const UNBUILT: Record<string, string> = {};

/** Where each flag or level is enforced, relative to src/worker (or src/shared). A new key fails until it is named here. */
const SITES: Record<string, Site> = {
  api: { file: 'platform/auth.ts' },
  'api.ipAllow': { file: 'modules/api-keys/ip-allow-gate.ts' },
  'api.orgRate': { file: 'modules/api-keys/plan-rate.ts' },
  'api.rateTier': { file: 'modules/api-keys/plan-rate.ts' },
  'audit.export': { file: 'modules/audit/routes.ts' },
  'brand.liveCode': {
    file: 'modules/settings/inherit.ts',
    callers: [['modules/settings/service.ts', 'planGateIssue(']],
  },
  'brand.mark': { file: 'modules/orgs/service-entitlements.ts' },
  bundles: { file: 'modules/bundles/routes.ts' },
  'identity.own': { file: 'modules/identities/identity-gates.ts' },
  'messages.scheduled': { file: 'modules/broadcasts/schedule-gate.ts' },
  nfc: { file: 'modules/nfc/policy.ts' },
  'nfc.lending': { file: 'modules/nfc/policy.ts' },
  'nfc.wallet': { file: VERSION, callers: PROMOTE },
  'passes.beacons': {
    file: VERSION,
    callers: [...(PROMOTE ?? []), ['modules/passes/repo-create-checks.ts', 'passJsonFeatures(']],
  },
  'passes.issuePaused': { file: 'modules/passes/repo-create-checks.ts' },
  'passes.locations': {
    file: VERSION,
    callers: [...(PROMOTE ?? []), ['modules/passes/repo-create-checks.ts', 'passJsonFeatures(']],
  },
  'passes.rolling': {
    file: 'modules/templates/rolling-gate.ts',
    callers: [
      ...(PROMOTE ?? []),
      ['modules/templates/versions.ts', 'assertRollingEntitled('],
      ['modules/passes/rolling-enable.ts', "entitled('passes.rolling')"],
    ],
  },
  print: { file: 'modules/prints/routes.ts' },
  'reports.full': { file: 'modules/metrics/routes.ts' },
  'roles.advanced': { file: 'modules/orgs/role-gate.ts' },
  'members.sync': { file: 'modules/org-scim/auth.ts' },
  'scanning.approvals': { file: 'modules/scan/help-gate.ts' },
  'scanning.desk': { file: 'modules/scan/allowed-surfaces.ts' },
  'scanning.display': { file: 'modules/scan/live-features.ts' },
  'scanning.displayCustom': { file: 'modules/scan/routes-display.ts' },
  'scanning.kioskWalkIn': { file: 'modules/kiosk/settings.ts' },
  'scanning.rules': {
    file: LIVE,
    callers: [
      ['modules/scan/scanner-mode.ts', 'assertLiveFeatures('],
      ['modules/scan/rules-gate.ts', 'liveNeeds('],
    ],
  },
  'scanning.selfCheckIn': { file: 'modules/kiosk/lookup-gate.ts' },
  'templates.uploads': { file: 'modules/templates/routes.ts' },
  'wallet.google': { file: 'shared/channels.ts' },
  'wallet.samsung': { file: 'shared/channels.ts' },
  webhooks: { file: 'modules/webhooks/repo-endpoints.ts' },
};

const source = (path: string): string | undefined => {
  const key = Object.keys(sources).find((k) => k.endsWith(`/${path.replace(/^modules\//, '')}`));
  return key === undefined ? undefined : sources[key];
};

describe('every flag and level of the registry is enforced', () => {
  const keys = ENTITLEMENT_KEYS.filter((k) => ['flag', 'level'].includes(entitlementDef(k).kind));

  it('names a site for every flag and level, and only those', () => {
    expect([...Object.keys(SITES), ...Object.keys(UNBUILT)].sort()).toEqual([...keys].sort());
  });

  it.each(Object.keys(UNBUILT))('%s is not read anywhere yet', (key) => {
    const users = Object.entries(sources)
      .filter(([, text]) => text.includes(`'${key}'`))
      .map(([path]) => path);
    expect(users, `name the enforcement site of '${key}' in SITES`).toEqual([]);
  });

  it.each(keys.filter((k) => !(k in UNBUILT)))('%s is enforced at its named site', (key) => {
    const site = SITES[key];
    expect(site, `name the enforcement site of '${key}'`).toBeDefined();
    if (!site) return;
    // A route's `feature:` rule, a service gate (`entitled`, `entitledIn`, `isEntitled`, `requireEntitled`), a
    // `{ key }` need or channel feature, a `key = '<key>'` plan condition, or a read of the org's value.
    const q = `'${key}'`;
    const call = new RegExp(
      `feature:\\s*(\\{\\s*key:\\s*)?${q}|(?:entitled|entitledIn|isEntitled|requireEntitled)\\([^;]{0,80}${q}|\\bkey:\\s*${q}|\\bkey = ${q}|\\[${q}\\]`,
    );
    expect(source(site.file), `${site.file} is not a source file`).toBeDefined();
    expect(call.test(source(site.file) ?? ''), `${site.file} does not enforce '${key}'`).toBe(true);
    for (const [caller, token] of site.callers ?? [])
      expect(source(caller)?.includes(token), `${caller} no longer calls ${token}`).toBe(true);
  });
});
