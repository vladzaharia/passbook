import { distinguishingLine } from '../../../shared/pass-view/distinguish.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { holderProjection, isRollingPass } from '../passes/rolling-holder.ts';
import { readStoredPassJson, scanCodeOf, stripStored } from '../passes/stored-pass-json.ts';
import { passJsonAtVersion } from '../public/repo.ts';

interface DetailPass {
  id: string;
  orgId: string;
  version: number;
  displayTitle: string | null;
  scanCodeDigest: string | null;
}

/**
 * "Tier: Plus" per pass, so two passes with one title read apart in the email; null when none.
 * A rolling pass's line comes from its holder projection, so it never prints the static scan code (D11).
 */
export async function passDetails(
  ctx: ServiceContext,
  passes: readonly DetailPass[],
): Promise<(string | null)[]> {
  const rolling = await isRollingPass(
    ctx.env.DB,
    passes.map((pass) => pass.id),
  );
  return Promise.all(
    passes.map(async (pass) => {
      const raw = await passJsonAtVersion(ctx.env.DB, pass.id, pass.version);
      if (!raw) return null;
      const stored = readStoredPassJson(raw);
      // The line holds neither the code nor its stored placeholder.
      const json = stripStored(
        rolling.has(pass.id)
          ? holderProjection(stored, await scanCodeOf(ctx, pass), true, {
              log: ctx.log,
              orgId: pass.orgId,
            })
          : stored,
      );
      return distinguishingLine(json, pass.displayTitle ?? undefined);
    }),
  );
}
