import { NotFoundError } from '../../../platform/errors.ts';
import { resolveTemplate } from '../../passes/builder.ts';
import { createPassRow } from '../../passes/create.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { activeRelease } from '../../templates/releases.ts';
import { kitTemplateId, requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

interface Holder {
  /** The kit template piece the pass is issued on. */
  template: string;
  email: string;
  input: Record<string, string>;
}

const person = (name: string, card: string, email: string) => ({ name, card, email });
const STAMP = {
  'pass:alex': person('Alex Morgan', 'CARD-0001', 'alex@example.com'),
  'pass:maya': person('Maya Patel', 'CARD-0002', 'maya@example.com'),
  'pass:leo': person('Leo Okafor', 'CARD-0003', 'leo@example.com'),
};
const DOOR = {
  'pass:door-alex': person('Alex Morgan', 'DOOR-0001', 'alex@example.com'),
  'pass:door-maya': person('Maya Patel', 'DOOR-0002', 'maya@example.com'),
  'pass:door-leo': person('Leo Okafor', 'DOOR-0003', 'leo@example.com'),
};

/** Stamp card passes (`pass:alex`) and door day passes (`pass:door-alex`, with a check-in action). */
const HOLDERS: Record<string, Holder> = {
  ...Object.fromEntries(
    Object.entries(STAMP).map(([k, h]) => [
      k,
      { template: 'template', email: h.email, input: { holder: h.name, cardNumber: h.card } },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(DOOR).map(([k, h]) => [
      k,
      {
        template: 'template:door',
        email: h.email,
        input: { memberName: h.name, memberId: h.card },
      },
    ]),
  ),
};

/** A Test pass on the kit template, issued as the person: it needs their own passes:operate. */
export const kitBuilder: KitBuilder = {
  async build(scope, piece) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const holder = HOLDERS[piece];
    if (!holder) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
    const templateId = await kitTemplateId(scope, holder.template);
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
      input: { ...manifest.sample, ...holder.input },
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
