import { NotFoundError } from '../../../platform/errors.ts';
import { resolveTemplate } from '../../passes/builder.ts';
import { createPassRow } from '../../passes/create.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { activeRelease } from '../../templates/releases.ts';
import { kitTemplateId, requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

const HOLDERS: Record<string, { name: string; card: string; email: string }> = {
  'pass:alex': { name: 'Alex Morgan', card: 'CARD-0001', email: 'alex@example.com' },
  'pass:maya': { name: 'Maya Patel', card: 'CARD-0002', email: 'maya@example.com' },
  'pass:leo': { name: 'Leo Okafor', card: 'CARD-0003', email: 'leo@example.com' },
};

/** A Test pass on the kit template, issued as the person: it needs their own passes:operate. */
export const kitBuilder: KitBuilder = {
  async build(scope, piece) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const holder = HOLDERS[piece];
    if (!holder) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
    const templateId = await kitTemplateId(scope);
    const release = await activeRelease(ctx, templateId, orgId, 'test', 'apple');
    if (!release)
      throw new NotFoundError('Make the practice template first.', 'PRACTICE_NOT_FOUND');
    const { manifest } = await resolveTemplate(ctx, orgId, templateId, release.version);
    const passId = ctx.ids.id();
    await createPassRow(ctx, {
      orgId,
      templateId,
      templateVersion: release.version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      input: { ...manifest.sample, holder: holder.name, cardNumber: holder.card },
      holderEmail: holder.email,
      sendEmail: false,
      passId,
      source: 'manual',
      mode: 'test',
      actor: { type: 'user', id: auth.userId },
      execution: { kind: 'tenant', authority },
    });
    return { kind: 'pass', id: passId };
  },
};
