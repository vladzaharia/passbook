import { z } from 'zod';
import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { RECORDS_OBJECT } from '../lib/objects.ts';
import { type ConnectorDefinition, declareCapabilities } from '../types.ts';

/** Zapier's Zaps subscribe to events through the hooks API; the connection holds the key and the hooks, never records. */
const definition: ConnectorDefinition<Record<string, never>, undefined> = {
  type: 'zapier',
  version: 1,
  displayName: CONNECTOR_NAME.zapier,
  description: 'Zaps start from PassBook events.',
  category: 'apis',
  order: 30,
  capabilities: declareCapabilities({ auth: 'none' }),
  egress: () => [],
  webhookReferenceMode: 'refs-only',
  configSchema: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
  objects: RECORDS_OBJECT,
  outputFields: {},
  defaults: { intervalSeconds: 3600, maxConcurrency: 1, requestsPerMinute: 60, timeoutMs: 15_000 },

  async test() {
    return { ok: true, detail: 'Zaps subscribe with the key.' };
  },

  async fetchRecord() {
    return { status: 'not_found' };
  },
};
export default definition;
