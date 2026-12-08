import type { FenceRow } from './org-b-fence-table-test-fixtures.ts';

const DEVICE = '/scanning-sessions/{session}/devices/{device}';

/** Device sub-routes and the Lobby controls: ids `session`, `device` (a kiosk), `screen` (a customer screen). The type switch runs last. */
export const kioskRows: readonly FenceRow[] = [
  { method: 'PATCH', path: DEVICE, body: { name: 'x' }, watch: ['scanners', 'device'] },
  {
    method: 'PUT',
    path: '/scanning-sessions/{session}/devices/{screen}/network',
    body: { cidrs: [] },
    watch: ['scanners', 'screen'],
  },
  { method: 'POST', path: `${DEVICE}/nfc-reader/forget`, watch: ['scanners', 'device'] },
  { method: 'POST', path: `${DEVICE}/reload`, body: {}, watch: ['scanners', 'device'] },
  { method: 'POST', path: `${DEVICE}/clear-pin-lock`, body: {}, watch: ['scanners', 'device'] },
  { method: 'GET', path: `${DEVICE}/kiosk-status`, watch: ['scanners', 'device'] },
  { method: 'POST', path: `${DEVICE}/pause`, body: {}, watch: ['scanners', 'device'] },
  { method: 'POST', path: `${DEVICE}/resume`, body: {}, watch: ['scanners', 'device'] },
  {
    method: 'POST',
    path: `${DEVICE}/type`,
    body: { type: 'scanner', revision: 1 },
    watch: ['scanners', 'device'],
  },
];
