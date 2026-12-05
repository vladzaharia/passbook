import type { Personalization } from '../../../passkit/types.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { createPassRow } from '../passes/create.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { voidPass } from '../passes/service.ts';
import { activeRelease } from '../templates/releases.ts';
import { registerPass } from './repo-practice.ts';

/**
 * The personas a Test pass can stand for without a time or a state the template does not give:
 * Taylor (green, then Already in; one per person) and Jordan (voided; one shared printed pass).
 * The rest need a window, a bundle or an earlier scan the mirror cannot fake faithfully.
 */
export const PRACTICE_PASS_PERSONAS: ReadonlyArray<{
  id: PersonaId;
  perStaff: boolean;
  voided: boolean;
}> = [
  { id: 'p1', perStaff: true, voided: false },
  { id: 'p2', perStaff: false, voided: true },
];

export interface PersonaPassInput {
  orgId: string;
  liveSessionId: string;
  templateId: string;
  staffId: string | null;
  generation: number;
  userId: string;
  authority: TenantPassWrite;
}

/** A template whose sample has a name field shows the persona with the Practice mark. */
const labelled = (sample: Personalization, name: string): Personalization =>
  typeof sample.name === 'string' ? { ...sample, name: `${name} (Practice)` } : sample;

/** One persona pass on a template, as a labelled Test pass. Null when the template has no Test release. */
export async function createPersonaPass(
  ctx: ServiceContext,
  input: PersonaPassInput,
  persona: (typeof PRACTICE_PASS_PERSONAS)[number],
) {
  const release = await activeRelease(ctx, input.templateId, input.orgId, 'test', 'apple');
  if (!release) return null;
  const manifest = (await resolveTemplate(ctx, input.orgId, input.templateId, release.version))
    .manifest;
  const actor = { type: 'user', id: input.userId } as const;
  const passId = ctx.ids.id();
  await createPassRow(ctx, {
    orgId: input.orgId,
    templateId: input.templateId,
    templateVersion: release.version,
    releaseId: release.id,
    releaseGeneration: release.generation,
    input: labelled(manifest.sample, PERSONAS[persona.id].name ?? persona.id),
    passId,
    source: 'manual',
    mode: 'test',
    actor,
    execution: { kind: 'tenant', authority: input.authority },
  });
  await registerPass(ctx.env.DB, {
    passId,
    orgId: input.orgId,
    liveSessionId: input.liveSessionId,
    personaId: persona.id,
    staffId: persona.perStaff ? input.staffId : null,
    templateId: input.templateId,
    generation: input.generation,
    now: ctx.clock.now(),
  });
  if (persona.voided)
    await voidPass(
      ctx,
      actor,
      passId,
      { orgId: input.orgId, mode: 'test', principal: 'session' },
      input.authority,
    );
  return passId;
}
