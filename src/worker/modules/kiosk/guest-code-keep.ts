import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { Personalization } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { GUEST_CODE_KIND } from '../passes/scan-code-at-rest.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { assertNoGuestSentinel } from './guest-code.ts';

/**
 * Every personalization write ends in one publish, so this is the one place a guest code is held: a write
 * from import, undo, bulk change or sync that leaves the code field out or empty keeps the stored value, and
 * one that carries any other value for it is refused (GUEST_CODE_RESERVED), whether or not a value is stored.
 * The PATCH route refuses the edit up front. Only rotate, which sets `allowGuestCode`, may change it. The template it
 * resolved comes back so the build of the same version does not read it again.
 */
export async function keepGuestCode(
  ctx: ServiceContext,
  current: Pass,
  next: Personalization,
): Promise<{ personalization: Personalization; template?: ResolvedTemplate }> {
  if (next === current.personalization) return { personalization: next };
  const template = await resolveTemplate(
    ctx,
    current.orgId,
    current.templateId,
    current.templateVersion,
  );
  const field = template.manifest.scan?.roles?.guestCode;
  const code = field ? current.personalization[field] : undefined;
  assertNoGuestSentinel(next, field && typeof code === 'string' ? field : undefined);
  if (!field) return { personalization: next, template };
  const supplied = next[field];
  if (supplied !== code && (typeof supplied === 'string' ? supplied !== '' : supplied != null))
    throw GUEST_CODE_KIND.reserved();
  if (typeof code !== 'string' || supplied === code) return { personalization: next, template };
  return { personalization: { ...next, [field]: code }, template };
}

/** A feed's mapped content for a pass: the same checks and the same held code field as any other write. */
export async function keepGuestContent<C extends { personalization: Personalization }>(
  ctx: ServiceContext,
  current: Pass,
  content: C,
): Promise<C> {
  const kept = await keepGuestCode(ctx, current, content.personalization);
  return { ...content, personalization: kept.personalization };
}
