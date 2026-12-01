import { stampInput } from '../../../passkit/behaviors/term/index.ts';
import type { Personalization, TemplateManifest } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** A term that starts at issue is stamped once, here, so no rebuild moves it. */
export function stampedAtIssue(
  ctx: ServiceContext,
  manifest: TemplateManifest,
  input: Personalization,
): Personalization {
  const issueInput = stampInput(manifest, 'issue');
  const issued = issueInput ? input[issueInput] : undefined;
  return issueInput && (issued === undefined || issued === null || issued === '')
    ? { ...input, [issueInput]: new Date(ctx.clock.now()).toISOString() }
    : input;
}
