import { describe, expect, it } from 'vitest';
import { WebhookEndpointSchema } from '../../../shared/contracts/webhooks-endpoints.ts';
import type { EndpointRow } from './repo-endpoints.ts';
import { toDto } from './service-dto.ts';

const row = (over: Partial<EndpointRow> = {}): EndpointRow => ({
  id: 'we1',
  orgId: 'org1',
  mode: 'live',
  url: 'https://hooks.zapier.com/hooks/standard/1/abcd1234',
  description: 'Northwind Climbing: pass.issued',
  eventTypes: ['pass.issued'],
  templateIds: null,
  apiVersion: '2026-11-20' as EndpointRow['apiVersion'],
  status: 'disabled',
  target: 'url',
  disabledAt: 1,
  failingSince: null,
  consecutiveFailures: 0,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastStatus: null,
  secretCreatedAt: null,
  previousSecretExpiresAt: null,
  ownerConnectionId: 'c1',
  disabledReason: 'revoked',
  verifiedAt: null,
  verifyFailedAt: null,
  createdBy: null,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('webhook endpoint DTO', () => {
  it.each(['revoked', 'plan', 'failures', null] as const)('carries disabledReason %s', (reason) => {
    const dto = toDto(row({ disabledReason: reason }), true);
    expect(dto.disabledReason).toBe(reason);
    expect(WebhookEndpointSchema.safeParse(dto).success).toBe(true);
  });
});
