import { expect } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import type { RequestCorrection } from '../../../shared/contracts/person-corrections.ts';
import { PersonalProfileSchema } from '../../../shared/contracts/person-profile.ts';
import { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { designateReviewer, requestCorrection } from './corrections.ts';
import { profileHttp, profileOwner } from './profile-test-fixtures.ts';

export const candidate = '1998-11-30';
export const original = '1999-11-30';

export async function account() {
  const clock = new ManualClock(TEST_NOW);
  const ctx = createServiceContext(await makeEnv(), { clock });
  const f = await profileHttp(ctx);
  const read = async () => PersonalProfileSchema.parse(await (await f.get()).json());
  async function reviewer() {
    const director = await profileOwner(ctx, true);
    const reviewer = await profileOwner(ctx, true);
    for (const user of [director, reviewer])
      await run(
        ctx.env.DB,
        `INSERT INTO platform_role_grants(id,user_id,role,granted_by,created_at)
        VALUES (?,?,'platform_admin',?,?)`,
        [ctx.ids.id(), user.owner.id, director.owner.id, clock.now()],
      );
    await designateReviewer(ctx, director.principal, reviewer.owner.id, true);
    return reviewer;
  }
  return { ctx, clock, f, read, reviewer };
}

export async function setup(scope: RequestCorrection = { birthDate: candidate }) {
  const { ctx, clock, f, read, reviewer } = await account();
  const initial = await read();
  expect((await f.patch({ birthDate: original }, initial.etag, 'first')).status).toBe(200);
  const after = await read();
  const request = await requestCorrection(ctx, f.principal, scope, after.etag, 'correction');
  const approval = () => ({
    decision: 'approve' as const,
    observedDate: candidate,
    source: 'attended_review' as const,
    originalReviewed: true as const,
    holderMatched: true as const,
    evidenceExpiresAt: clock.now() + 86400000,
    expectedUserId: f.owner.id,
    expectedRevision: 1,
  });
  return { ctx, clock, f, read, after, request, reviewer, approval };
}
