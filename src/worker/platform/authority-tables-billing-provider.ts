import type { TableScope } from './authority-tables.ts';

/** Provider port (0463): credits are inserted by the money route; refs, outbox and inbound events by the billing jobs. */
export const BILLING_PROVIDER_TABLES: Readonly<Record<string, TableScope>> = {
  billing_credits: { org: 'org_id', conflict: ['org_id', 'idempotency_key'] },
  billing_provider_refs: { org: 'org_id', conflict: ['provider', 'entity', 'local_id'] },
  billing_outbox: { org: 'org_id', conflict: ['provider', 'idempotency_key'] },
  billing_inbound_events: {
    org: null,
    platform: {
      rows: true,
      columns: [
        'state',
        'attempts',
        'lease_until',
        'lease_token',
        'outcome_code',
        'org_id',
        'finished_at',
      ],
    },
    conflict: ['provider', 'remote_event_id'],
  },
};
