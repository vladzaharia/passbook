import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { Personalization } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_KIND } from '../passes/guest-code-seal.ts';
import type { Pass } from '../passes/repo-map.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';

/**
 * Every personalization write ends in one publish, so this is the one place the guest code field is held. The
 * field belongs to the server: on a pass that holds a guest code, a write from the API, import, undo, bulk change, sync or a
 * connector that carries a value for it other than the stored one is refused with `GUEST_CODE_RESERVED`. A write that leaves it
 * out (or empty) keeps the stored value. Only rotate, which passes `guestRotation`, changes the code and writes the mark. The
 * template it resolved comes back so the build of the same version does not read it again.
 */
export async function keepGuestCode(
  ctx: ServiceContext,
  current: Pass,
  next: Personalization,
  rotating = false,
): Promise<{ personalization: Personalization; template?: ResolvedTemplate }> {
  if (!rotating && next === current.personalization) return { personalization: next };
  const template = await resolveTemplate(
    ctx,
    current.orgId,
    current.templateId,
    current.templateVersion,
  );
  const field = template.manifest.scan?.roles?.guestCode;
  if (!field) return { personalization: next, template };
  // A rotation puts the mark in the field in the same publish, so a pass that held an older form of the
  // value (or moved onto a guest plan) shows the new code.
  if (rotating)
    return { personalization: { ...next, [field]: GUEST_CODE_KIND.sentinel }, template };
  const given = next[field];
  const code = current.personalization[field];
  const held = code === GUEST_CODE_KIND.sentinel;
  if (
    typeof given === 'string' &&
    given !== '' &&
    given !== code &&
    (held || given === GUEST_CODE_KIND.sentinel)
  )
    throw GUEST_CODE_KIND.reserved();
  if (typeof code !== 'string' || given === code) return { personalization: next, template };
  return { personalization: { ...next, [field]: code }, template };
}
