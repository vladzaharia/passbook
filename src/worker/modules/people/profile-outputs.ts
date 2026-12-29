import type { Check } from '../../platform/authority-checks.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { openField, selectedContact } from './fields.ts';
import {
  availableHeads,
  type Beneficiary,
  contactEvidence,
  dateEvidence,
  type OutputScope,
  outputChecks,
  outputSubject,
} from './repo-outputs.ts';

export const SOURCES = {
  full_name: 'full_name',
  birth_date: 'birth_date',
  age: 'birth_date',
  age_range: 'birth_date',
  age_threshold: 'birth_date',
  email: 'email',
  address: 'address',
  city: 'address',
  portrait: 'portrait',
} as const;
export type ProfileOutput = keyof typeof SOURCES;

interface OutputHead {
  field: string;
  version: string;
  assurance: 'self' | 'endpoint' | 'verified';
}

export async function currentHeads(
  ctx: ServiceContext,
  person: Pick<Beneficiary, 'id' | 'profileRevision' | 'userId' | 'recoveryEpoch'>,
  names: string[],
  checks: Check[],
) {
  const now = ctx.clock.now();
  const rows = await availableHeads(ctx.env.DB, person, names, now);
  const heads: OutputHead[] = [];
  for (const head of rows) {
    if (head.assurance === 'verified' && (!head.proofUntil || head.proofUntil <= now)) continue;
    if (head.field === 'email') {
      if (head.assurance !== 'endpoint') continue;
      const ref = await selectedContact(
        ctx,
        person.userId,
        person.recoveryEpoch,
        await openField(ctx, person.id, head),
      );
      if (!ref || ref.verifiedAt > now) continue;
      checks.push(contactEvidence(person.userId, ref));
    }
    if (head.field === 'birth_date') checks.push(dateEvidence(person.id, head, now));
    heads.push({ field: head.field, version: head.versionId, assurance: head.assurance });
  }
  return heads;
}

// Tests use only explicit, synthetic fixtures after opting into that organization.
// No personal field query, real contact address or authenticated photo crosses the mode boundary.
function exampleHead(field: string, revision: number): OutputHead | undefined {
  if (field === 'portrait' && revision === 0) return undefined;
  return {
    field,
    version: `example-${revision}`,
    assurance: field === 'email' ? 'endpoint' : 'self',
  };
}

export async function prepareProfileOutputs(
  ctx: ServiceContext,
  scope: OutputScope,
  outputs: readonly ProfileOutput[],
) {
  if (
    outputs.length === 0 ||
    new Set(outputs).size !== outputs.length ||
    outputs.some((o) => !Object.hasOwn(SOURCES, o))
  ) {
    throw new BadRequestError('Choose specific details to share.', 'PROFILE_OUTPUT_INVALID');
  }
  const person = await outputSubject(ctx.env.DB, scope);
  if (!person) throw new NotFoundError();
  const { profileRevision, recoveryEpoch } = person;
  const names = [...new Set(outputs.map((o) => SOURCES[o]))];
  const checks = outputChecks(scope, person);
  const heads = scope.mode === 'test' ? [] : await currentHeads(ctx, person, names, checks);
  const fields = await Promise.all(
    outputs.map(async (output) => {
      const source = SOURCES[output];
      const head =
        scope.mode === 'test'
          ? exampleHead(source, profileRevision)
          : heads.find((h) => h.field === source);
      const version = head
        ? await sha256Base64Url(
            JSON.stringify([
              'output',
              scope.orgId,
              scope.mode,
              scope.passId,
              scope.relationshipId,
              scope.relationshipGeneration,
              person.id,
              recoveryEpoch,
              output,
              head.version,
            ]),
          )
        : null;
      return { output, available: !!head, assurance: head?.assurance ?? null, version };
    }),
  );
  return { checks, profileRevision, recoveryEpoch, fields };
}
