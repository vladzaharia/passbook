import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import type { StaffOutput } from '../../../shared/contracts/scan-profile-view.ts';
import { staffOutputs } from '../people/release.ts';
import type { ScanActor } from './actor.ts';
import { earlierVisits } from './repo-observations.ts';
import type { ViewerReceipt } from './repo-profile-outcome.ts';

// A retained access receipt is evidence, not permission to show an old visit.
const VISIT_WINDOW_MS = 30 * 86_400_000;

function name(outputs: StaffOutput[]) {
  return outputs.find((o) => o.output === 'full_name')?.value;
}

export async function compareVisits(
  db: D1Database,
  actor: ScanActor,
  policy: ProfileSharingPolicy,
  receipt: ViewerReceipt,
  outputs: StaffOutput[],
  now: number,
): Promise<{ prior?: { scanId: string; name: string }; earlierPortraits?: string[] }> {
  if (
    !receipt.historyZoneId ||
    policy.history === 'none' ||
    policy.use !== 'ongoing' ||
    policy.updates !== 'follow_updates'
  )
    return {};
  const visits = await earlierVisits(db, actor, receipt, now - VISIT_WINDOW_MS);
  if (!visits.length) return {};
  const canReadNames = policy.history !== 'permitted_portraits';
  const currentName = name(outputs);
  const current = outputs.find((o) => o.output === 'portrait')?.version;
  const portraits = new Set<string>();
  let prior: { scanId: string; name: string } | undefined;
  for (const [index, visit] of visits.entries()) {
    if (visit.revision >= receipt.profileRevision) continue;
    const earlier = staffOutputs(policy, visit.revision, now);
    if (!earlier) continue;
    const previousName = name(earlier);
    // Each Test sample edit rotates the name. Two rotations can restore the same value.
    // Only the name from the last authorized visit can ever be returned on a history click.
    const restored = actor.mode === 'test' && receipt.profileRevision - visit.revision >= 2;
    if (
      index === 0 &&
      canReadNames &&
      currentName &&
      previousName &&
      (currentName !== previousName || restored)
    )
      prior = { scanId: visit.scanId, name: previousName };
    const portrait = earlier.find((o) => o.output === 'portrait')?.version;
    if (current && portrait && portrait !== current && policy.history !== 'permitted_names')
      portraits.add(portrait);
    if (portraits.size === 3) break;
  }
  return { prior, ...(portraits.size ? { earlierPortraits: [...portraits] } : {}) };
}
