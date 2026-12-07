import { CLOSED, type FenceRow } from './org-b-fence-table-test-fixtures.ts';

/** Zones, agreements, hosts: ids `zone`, `pass`, `agreement`, `version`, `vno` (its number), `host`. */
export const tenantRows: readonly FenceRow[] = [
  {
    method: 'POST',
    path: '/scan-zones',
    body: { orgId: '{org}', key: 'new-zone', name: 'New' },
    count: 'scan_zones',
  },
  {
    method: 'PATCH',
    path: '/scan-zones/{zone}',
    body: { name: 'x' },
    watch: ['scan_zones', 'zone'],
  },
  { method: 'POST', path: '/scan-zones/{zone}/archive', body: {}, watch: ['scan_zones', 'zone'] },
  { method: 'POST', path: '/scan-zones/{zone}/restore', body: {}, watch: ['scan_zones', 'zone'] },
  { method: 'POST', path: '/scan-zones/visits/{pass}/reset', body: {}, watch: ['passes', 'pass'] },
  {
    method: 'POST',
    path: '/scan-agreements?orgId={org}',
    body: { kind: 'waiver', title: 'New' },
    count: 'scan_agreements',
  },
  { method: 'GET', path: '/scan-agreements/{agreement}', same: CLOSED },
  {
    method: 'PATCH',
    path: '/scan-agreements/{agreement}',
    body: { title: 'x' },
    watch: ['scan_agreements', 'agreement'],
  },
  {
    method: 'POST',
    path: '/scan-agreements/{agreement}/versions',
    body: { title: 'x', body: 'y', requiresReaccept: false },
    watch: ['scan_agreement_versions', 'version'],
    count: 'scan_agreement_versions',
  },
  {
    method: 'PATCH',
    path: '/scan-agreements/{agreement}/versions/{vno}',
    body: { title: 'x', body: 'y' },
    watch: ['scan_agreement_versions', 'version'],
  },
  {
    method: 'POST',
    path: '/scan-agreements/{agreement}/versions/{vno}/publish',
    body: {},
    watch: ['scan_agreement_versions', 'version'],
  },
  { method: 'GET', path: '/passes/{pass}/agreements' },
  {
    method: 'POST',
    path: '/scan-hosts?orgId={org}',
    body: { displayName: 'New', email: 'new@x.test', notify: false },
    count: 'scan_hosts',
  },
  {
    method: 'PATCH',
    path: '/scan-hosts/{host}',
    body: { active: false },
    watch: ['scan_hosts', 'host'],
  },
];
