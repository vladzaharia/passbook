import { ValidationError } from '../../platform/errors.ts';
import { assertPublicHost, platformHostsOf } from '../../platform/safe-fetch.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { countOrgTemplates } from './repo-api.ts';
import { resolverFor } from './resolver-memo.ts';
import { normalizeEndpointUrl } from './url.ts';

/** The static rules, then the host's addresses: a private or unresolvable host is refused at save time. */
export async function checkedUrl(ctx: ServiceContext, raw: string): Promise<string> {
  const url = normalizeEndpointUrl(raw, platformHostsOf(ctx.env));
  await assertPublicHost(
    new URL(url).hostname,
    resolverFor(ctx.env, () => ctx.clock.now()),
  );
  return url;
}

/** A template filter names the org's own templates only. */
export async function checkTemplates(
  ctx: ServiceContext,
  orgId: string,
  ids: readonly string[] | null | undefined,
) {
  if (!ids) return null;
  const unique = [...new Set(ids)];
  if ((await countOrgTemplates(ctx.env.DB, orgId, unique)) !== unique.length)
    throw new ValidationError(
      'A template does not belong to this organization.',
      [{ path: 'templateIds', message: 'Unknown template', code: 'custom' }],
      'UNKNOWN_TEMPLATE',
    );
  return unique;
}
