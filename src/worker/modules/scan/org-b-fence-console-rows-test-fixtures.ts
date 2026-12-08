import type { FenceRow } from './org-b-fence-table-test-fixtures.ts';

const EVENT_TIMES = { opensAt: 1_795_129_200_000, closesAt: 1_795_212_000_000 };

/** Scanners, events, staff, sessions: ids `scanner`, `event`, `staff`, `badge`, `session`, `template`. */
export const consoleRows: readonly FenceRow[] = [
  {
    method: 'POST',
    path: '/scanners',
    body: {
      orgId: '{org}',
      name: 'New',
      kind: 'device',
      accepts: { templateIds: ['{template}'] },
      timeZone: 'UTC',
    },
    count: 'scanners',
  },
  {
    method: 'PATCH',
    path: '/scanners/{scanner}',
    body: { name: 'x' },
    watch: ['scanners', 'scanner'],
  },
  { method: 'POST', path: '/scanners/{scanner}/pairing', body: {}, watch: ['scanners', 'scanner'] },
  { method: 'GET', path: '/scanners/{scanner}/pairing', watch: ['scanners', 'scanner'] },
  { method: 'POST', path: '/scanners/{scanner}/token', body: {}, watch: ['scanners', 'scanner'] },
  { method: 'POST', path: '/scanners/{scanner}/revoke', body: {}, watch: ['scanners', 'scanner'] },
  {
    method: 'POST',
    path: '/scanners/{scanner}/mode',
    body: { mode: 'test' },
    watch: ['scanners', 'scanner'],
  },
  {
    method: 'POST',
    path: '/scan-events',
    body: {
      orgId: '{org}',
      name: 'New',
      templateIds: ['{template}'],
      ...EVENT_TIMES,
      timeZone: 'UTC',
    },
    count: 'scan_events',
  },
  {
    method: 'PATCH',
    path: '/scan-events/{event}',
    body: { name: 'x' },
    watch: ['scan_events', 'event'],
  },
  {
    method: 'POST',
    path: '/scan-events/{event}/scanners',
    body: { scannerIds: [] },
    watch: ['scan_events', 'event'],
  },
  {
    method: 'POST',
    path: '/scan-events/{event}/archive',
    body: {},
    watch: ['scan_events', 'event'],
  },
  {
    method: 'POST',
    path: '/scan-staff',
    body: { orgId: '{org}', name: 'New', role: 'door' },
    idem: true,
    count: 'scan_staff',
  },
  {
    method: 'PATCH',
    path: '/scan-staff/{staff}?orgId={org}',
    body: { name: 'x' },
    watch: ['scan_staff', 'staff'],
  },
  {
    method: 'POST',
    path: '/scan-staff/{staff}/reset-pin?orgId={org}',
    body: {},
    watch: ['scan_staff', 'staff'],
  },
  {
    method: 'POST',
    path: '/scan-staff/{staff}/badges/{badge}/invite?orgId={org}',
    watch: ['scan_staff_badges', 'badge'],
  },
  {
    method: 'POST',
    path: '/scanning-sessions/setup',
    body: { orgId: '{org}', doors: [{ name: 'Door', admits: { any: true } }] },
    idem: true,
    count: 'scanners',
  },
  {
    method: 'PATCH',
    path: '/scanning-sessions/{session}',
    body: { name: 'x' },
    watch: ['scanning_sessions', 'session'],
  },
  {
    method: 'POST',
    path: '/scanning-sessions/{session}/hold',
    body: { action: 'close' },
    watch: ['scanning_sessions', 'session'],
  },
  {
    method: 'POST',
    path: '/scanning-sessions/{session}/devices',
    body: { name: 'd', surface: 'phone' },
    watch: ['scanning_sessions', 'session'],
    count: 'scanners',
  },
  {
    method: 'POST',
    path: '/scanning-sessions/{session}/devices/type',
    body: { deviceIds: ['{device}'], type: 'scanner' },
    idem: true,
    watch: ['scanners', 'device'],
  },
  {
    method: 'POST',
    path: '/scanning-sessions/{session}/archive',
    body: {},
    watch: ['scanning_sessions', 'session'],
  },
  {
    method: 'POST',
    path: '/scanning-sessions/{session}/restore',
    body: {},
    watch: ['scanning_sessions', 'session'],
  },
];
