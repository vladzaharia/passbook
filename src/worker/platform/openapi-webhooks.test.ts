import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/index.ts';
import { validateAgainst } from '../../../test/helpers/openapi-validate.ts';
import { WEBHOOK_EVENT_TYPES } from '../../shared/contracts/webhooks.ts';
import { createApp } from '../app.ts';
import { buildEnvelope, testEnvelope } from '../modules/webhooks/payload.ts';
import { buildOpenApiDocument } from './openapi-document.ts';

const doc = buildOpenApiDocument(createApp({ stores: fakeAuth().stores })) as {
  webhooks: Record<
    string,
    { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }
  >;
  components: { schemas: Record<string, object> };
};

const HELP = {
  requestId: 'h1',
  sessionId: 'se1',
  scannerId: 's1',
  requesterClass: 'kiosk',
  kind: 'help',
  topic: 'kiosk_help',
  level: 'normal',
  raisedAt: 1764000000000,
};

/** Ledger data for the types whose allowlist has required fields. */
const DATA: Partial<Record<string, object>> = {
  'pass.channels_changed': { channel: 'paper', from: 'off', to: 'on', source: 'pass' },
  'pass.printed': { printId: 'pr1', generation: 1 },
  'pass.print_voided': { printId: 'pr1' },
  'pass.replaced': { replacedBy: 'p2' },
  'connection.run_failed': { runId: 'r1', trigger: 'schedule' },
  'connection.health_changed': { from: 'healthy', to: 'failing' },
  'connection.conflict': { passId: 'p1', object: 'member', field: 'name', winner: 'platform' },
  'connection.op_failed': { opId: 'o1', object: 'member', kind: 'update', attempts: 9 },
  'help_request.opened': HELP,
  'help_request.escalated': { ...HELP, level: 'escalated' },
  'help_request.resolved': { ...HELP, outcome: 'handled', resolvedBy: 'responder' },
  'help_request.expired': { ...HELP, stage: 'request' },
  'scanner.status_changed': {
    scannerId: 's1',
    sessionId: 'se1',
    deviceRole: 'kiosk',
    status: 'paused',
  },
  'scanner.type_changed': { scannerId: 's1', sessionId: 'se1', from: 'scanner', to: 'kiosk' },
};

describe('openapi webhooks', () => {
  it('lists every event type with a component body', () => {
    expect(Object.keys(doc.webhooks).sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort());
    for (const hook of Object.values(doc.webhooks)) {
      const ref = hook.post.requestBody.content['application/json']?.schema.$ref;
      expect(ref).toMatch(/^#\/components\/schemas\/[A-Za-z]+Event$/);
      expect(doc.components.schemas[ref?.split('/').pop() ?? '']).toBeTruthy();
    }
  });

  it('validates the events the dispatcher builds against their component', () => {
    for (const type of WEBHOOK_EVENT_TYPES) {
      const isConnection = type.startsWith('connection.');
      const isHelp = type.startsWith('help_request.');
      const noPass = isConnection || isHelp || type.startsWith('scanner.');
      const event =
        type === 'webhook.test'
          ? testEnvelope({ id: 'e1', orgId: 'o1', mode: 'live', now: 1764000000000 })
          : buildEnvelope({
              seq: 1,
              eventId: 'e1',
              orgId: 'o1',
              mode: 'live',
              passId: noPass ? null : 'p1',
              templateId: noPass ? null : 't1',
              ...(isConnection ? { connectionId: 'c1', connectorType: 'demo' } : {}),
              ...(isHelp ? { helpRequestId: 'h1' } : {}),
              externalId: null,
              type,
              kind: type,
              device: null,
              deviceCount: null,
              actorType: null,
              data: JSON.stringify(DATA[type] ?? {}),
              at: 1764000000000,
            });
      const ref = doc.webhooks[type]?.post.requestBody.content['application/json']?.schema.$ref;
      expect(validateAgainst(doc, { $ref: ref }, event), type).toEqual([]);
    }
  });
});
