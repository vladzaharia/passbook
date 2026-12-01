import type { ServiceContext } from '../../platform/service-context.ts';
import { lapsePersonalOrg, restorePersonalOrg } from '../orgs/personal-lapse.ts';
import type { Verdict } from './classify.ts';
import { statesOfSubject } from './repo-state.ts';

/**
 * Drain post-step for the `personal` role (skipped in a dry run by the caller). Entitled is a PassBook grant with
 * its group seen present (`ok`, or just added): an org suspended by a lapse comes back, no other. Lapsed is no
 * grant (revoked, or a demoted admin who never had one) or a hold the drain applied: the org is suspended. An
 * external group (no grant) lapses nothing and restores nothing; a hold the cap kept as a report changes nothing.
 */
export async function personalStep(
  ctx: ServiceContext,
  subject: string,
  userId: string,
  f: { wanted: boolean; verdict: Verdict | undefined; held: boolean; adding: boolean },
): Promise<void> {
  // A just-added group counts as seen, so a re-grant restores the org in the run that adds it.
  const added =
    f.adding &&
    (await statesOfSubject(ctx.env.DB, subject)).some(
      (s) => s.target === 'personal' && s.observed === 1 && s.presence === 'passbook',
    );
  const entitled = f.wanted && (f.verdict === 'ok' || added);
  const lapsed = f.wanted ? f.held || f.verdict === 'held' : f.verdict !== 'external';
  if (entitled) await restorePersonalOrg(ctx, userId);
  else if (lapsed) await lapsePersonalOrg(ctx, userId);
}
