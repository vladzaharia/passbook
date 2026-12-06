import { ForbiddenError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ConnectionAuthority } from './access.ts';
import { connectorItem, requireConnectorEntitled } from './entitlement.ts';
import { assertFileInput } from './files-service.ts';
import { assertMayIssue, createIssues } from './issuing.ts';
import { validateMapping } from './mapping.ts';
import { assertOnMissing } from './on-missing-policy.ts';
import { assertOutboundRules } from './ops-api.ts';
import { type CreateInput, secretsFor } from './service-shared.ts';
import {
  assertFileIdAllowed,
  assertModeSupported,
  assertOrg,
  assertPointer,
  assertSafeUrls,
  assertTemplateUsable,
  orgZoneOf,
  parseWith,
  prepare,
  requireConnector,
} from './validate.ts';
import { validateVoidWhen } from './void-when.ts';

/** Everything a create checks before it writes: authority, config, mode, rules, template and URLs. */
export async function preflightCreate(
  sctx: ServiceContext,
  input: CreateInput,
  authority?: ConnectionAuthority,
) {
  if (authority && authority.orgId !== input.orgId) throw new ForbiddenError();
  const issues = createIssues(input);
  if (issues) assertMayIssue(authority);
  const def = requireConnector(input.connectorType);
  await assertOrg(sctx, input.orgId);
  assertFileIdAllowed(def, input.fileId);
  const now = sctx.clock.now();
  const config = prepare(def, parseWith(def.configSchema, input.config, 'config'), {
    now,
    timeZone: await orgZoneOf(sctx, input.orgId),
  });
  await requireConnectorEntitled(sctx, input.orgId, connectorItem(def.type, config));
  assertFileInput(def, input.fileId, true);
  const mode =
    input.mode ??
    (def.capabilities.poll ? 'poll' : def.capabilities.webhook ? 'webhook' : 'manual');
  assertModeSupported(def, mode);
  if (input.onMissing) assertOnMissing(def, config, mode, input.onMissing);
  validateMapping(input.mapping);
  if (input.voidWhen) validateVoidWhen(input.voidWhen);
  assertPointer(input.holderEmailField, 'holderEmailField');
  assertOutboundRules(def, { enabled: input.outbound, deleteOnVoid: input.deleteOnVoid });
  if (input.defaultTemplateId)
    await assertTemplateUsable(sctx, input.orgId, input.defaultTemplateId);
  if (input.autoCreate && !input.defaultTemplateId) {
    throw new ValidationError('Auto-create needs a default template.', [
      { path: 'defaultTemplateId', message: 'Required with autoCreate.' },
    ]);
  }
  if (input.webhookSecret && !def.capabilities.webhook) {
    throw new ValidationError('This connector takes no webhooks.', [
      { path: 'webhookSecret', message: 'Not supported.' },
    ]);
  }
  await assertSafeUrls(sctx, def.urls?.(config) ?? []);
  const secretsJson = input.secrets ? secretsFor(def, input.secrets) : null;
  return { issues, def, now, config, mode, secretsJson };
}
