import { NotFoundError } from '../../../platform/errors.ts';
import { archiveScanningSession } from '../../scan/scanning-session-archive.ts';
import { captureConsoleSessionCountAuthority } from '../../scan/scanning-session-dto.ts';
import { loadScanningSession, updateScanningSession } from '../../scan/scanning-sessions.ts';
import { sessionAuthority } from '../../scan/target-authority.ts';
import { sessionCreator } from '../repo-kit.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** The row of a Test session of this org; Live, another org's or a missing one is not found. */
async function testSession({ ctx, orgId }: PracticeScope, id: string) {
  try {
    const row = await loadScanningSession(ctx, id, 'test', orgId);
    if (row.org_id !== orgId || row.mode !== 'test') throw notFound();
    return row;
  } catch (e) {
    throw e instanceof NotFoundError ? notFound() : e;
  }
}

/** A practice session: ended, then archived through the session service (its fence and device sign-out). */
export const practiceKind: PracticeKind = {
  label: 'Practice session',
  async verify(scope, id) {
    const { ctx, auth, orgId } = scope;
    await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    await testSession(scope, id);
    const made = await sessionCreator(ctx.env.DB, orgId, id);
    if (!made) throw notFound();
    return made;
  },
  async discard(scope, id) {
    const { ctx, auth, orgId } = scope;
    const authority = await sessionAuthority(ctx, auth, orgId, 'scanning:manage');
    const read = await sessionAuthority(ctx, auth, orgId, 'scanning:read');
    const row = await testSession(scope, id);
    // An archived session is already gone: skipped, never written to.
    if (row.archived_at !== null) return;
    const count = () => captureConsoleSessionCountAuthority(ctx, auth, read);
    // A fresh session counts as in use; ending it first lets the archive through.
    if (row.status !== 'ended')
      await updateScanningSession(
        ctx,
        auth.userId,
        id,
        { status: 'ended' },
        authority,
        await count(),
      );
    await archiveScanningSession(ctx, auth.userId, id, authority, await count());
  },
};
