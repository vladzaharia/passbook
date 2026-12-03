import { ConflictError } from '../../platform/errors.ts';
import type { EndpointRow } from './repo-endpoints.ts';

/** An endpoint a Zapier connection owns changes only through that connection (its Zaps, or the connection's own delete). */
export function assertUnowned(endpoint: EndpointRow): EndpointRow {
  if (endpoint.ownerConnectionId !== null)
    throw new ConflictError(
      'Managed by its Zapier connection. Turn the Zap off in Zapier.',
      'WEBHOOK_ENDPOINT_OWNED',
    );
  return endpoint;
}
