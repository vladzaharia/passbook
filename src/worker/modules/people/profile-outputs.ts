import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  availableHeads,
  type OutputHead,
  type OutputScope,
  outputChecks,
  outputSubject,
} from './repo-outputs.ts';

const SOURCES = {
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

// Tests use only explicit, synthetic fixtures after opting into that organization.
// No personal field query, real contact address or authenticated photo crosses the mode boundary.
function exampleHead(field: string): OutputHead | undefined {
  if (field === 'portrait') return undefined;
  return { field, version: 'example-1', assurance: field === 'email' ? 'endpoint' : 'self' };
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
  const heads = scope.mode === 'test' ? [] : await availableHeads(ctx.env.DB, person, names);
  const fields = await Promise.all(
    outputs.map(async (output) => {
      const source = SOURCES[output];
      const head =
        scope.mode === 'test' ? exampleHead(source) : heads.find((h) => h.field === source);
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
  return { checks: outputChecks(scope, person), profileRevision, recoveryEpoch, fields };
}
