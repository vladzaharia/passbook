import type { ServiceContext } from '../../platform/service-context.ts';
import { type PassLinks, passLinks } from './pass-links.ts';
import type { Pass } from './repo.ts';

/** The links of a pass that is not a linked badge pass; a test that expects them fails loudly. */
export async function linksOf(ctx: ServiceContext, pass: Pass, token?: string): Promise<PassLinks> {
  const links = await passLinks(ctx, pass, 'view', token);
  if (!links) throw new Error('The pass has no links.');
  return links;
}
