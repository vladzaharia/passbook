import type { WebhookEndpointDto } from '../../../shared/contracts/webhooks.ts';
import type { EndpointRow } from './repo-endpoints.ts';
import { maskUrl } from './url.ts';

export function toDto(e: EndpointRow, canManage: boolean): WebhookEndpointDto {
  return {
    id: e.id,
    orgId: e.orgId,
    mode: e.mode,
    url: canManage ? e.url : null,
    urlMasked: maskUrl(e.url),
    description: e.description,
    eventTypes: e.eventTypes as WebhookEndpointDto['eventTypes'],
    templateIds: e.templateIds,
    apiVersion: e.apiVersion,
    status: e.status,
    target: e.target,
    failingSince: e.failingSince,
    disabledAt: e.disabledAt,
    lastSuccessAt: e.lastSuccessAt,
    lastFailureAt: e.lastFailureAt,
    lastStatus: e.lastStatus,
    secretCreatedAt: e.secretCreatedAt,
    previousSecretExpiresAt: e.previousSecretExpiresAt,
    ownerConnectionId: e.ownerConnectionId,
    disabledReason: e.disabledReason,
    verifiedAt: e.verifiedAt,
    createdAt: e.createdAt,
  };
}
