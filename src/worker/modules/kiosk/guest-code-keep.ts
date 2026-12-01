import type { Personalization } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';

/**
 * Every personalization write ends in one publish, so this is the one place a guest code is held: a write
 * from import, undo, bulk change or sync that carries another value (or none) for the code field keeps the
 * stored value, silently, so a file or feed with that column never fails a whole run. The PATCH route
 * refuses the edit up front instead. Only rotate, which sets `allowGuestCode`, may change it.
 */
export async function keepGuestCode(
  ctx: ServiceContext,
  current: Pass,
  next: Personalization,
): Promise<Personalization> {
  if (next === current.personalization) return next;
  const template = await resolveTemplate(
    ctx,
    current.orgId,
    current.templateId,
    current.templateVersion,
  );
  const field = template.manifest.scan?.roles?.guestCode;
  const code = field ? current.personalization[field] : undefined;
  if (!field || typeof code !== 'string' || next[field] === code) return next;
  return { ...next, [field]: code };
}
