import {
  PracticeHistorySchema,
  PracticeKitBodySchema,
  PracticeKitParamSchema,
  PracticeKitQuerySchema,
  PracticeKitSchema,
  PracticeResetBodySchema,
  PracticeStaffParamSchema,
} from '../../../shared/contracts/scan-practice-kit.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { ForbiddenError, ValidationError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { resetPractice } from './practice-device.ts';
import { getPracticeKit, practiceHistory, syncPracticeKit } from './practice-kit.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

/** Console only, like the neighbouring scanner setup routes: practice signs passes as a person. */
const READ = { human: true, requestMode: true } as const;
const WRITE = READ;

export const scanPracticeRoutes = createRouter();

/**
 * The Live session, then the caller's proof in its org. Practice acts in Test: the Test header is
 * required so the pass authority is a Test one.
 */
async function liveSession(c: Parameters<typeof serviceContext>[0], id: string, manage: boolean) {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session') throw new ForbiddenError();
  if (modeOf(auth) !== 'test')
    throw new ValidationError('Practice runs in Test mode.', [], 'PRACTICE_TEST_MODE');
  const live = await loadScanningSession(ctx, id, 'live');
  await sessionAuthority(ctx, auth, live.org_id, manage ? 'scanning:manage' : 'scanning:read');
  return { ctx, auth, live };
}

async function actorOf(c: Parameters<typeof serviceContext>[0], orgId: string) {
  const ctx = serviceContext(c);
  return {
    userId: currentUserId(c),
    authority: await tenantAuthorityOf(ctx, authOf(c), orgId, 'passes:operate'),
    setupAuthority: await tenantAuthorityOf(ctx, authOf(c), orgId, 'scanning:manage'),
  };
}

register(
  scanPracticeRoutes,
  'scanners',
  {
    method: 'post',
    path: '/kits',
    summary: 'Create or sync a practice kit',
    auth: WRITE,
    body: PracticeKitBodySchema,
    response: PracticeKitSchema,
  },
  async (c) => {
    const { sessionId, staffId } = c.req.valid('json');
    const { ctx, live } = await liveSession(c, sessionId, true);
    return c.json(await syncPracticeKit(ctx, live, await actorOf(c, live.org_id), staffId ?? null));
  },
);

register(
  scanPracticeRoutes,
  'scanners',
  {
    method: 'get',
    path: '/kits/{sessionId}',
    summary: 'Practice kit',
    auth: READ,
    params: PracticeKitParamSchema,
    query: PracticeKitQuerySchema,
    response: PracticeKitSchema,
  },
  async (c) => {
    const { ctx, live } = await liveSession(c, c.req.valid('param').sessionId, false);
    return c.json(await getPracticeKit(ctx, live, c.req.valid('query').staffId ?? null));
  },
);

register(
  scanPracticeRoutes,
  'scanners',
  {
    method: 'post',
    path: '/kits/{sessionId}/staff/{staffId}/reset',
    summary: 'Reset practice for a staff member',
    auth: WRITE,
    params: PracticeStaffParamSchema,
    body: PracticeResetBodySchema,
    response: PracticeKitSchema,
  },
  async (c) => {
    const { sessionId, staffId } = c.req.valid('param');
    const { ctx, live } = await liveSession(c, sessionId, true);
    return c.json(
      await resetPractice(
        ctx,
        live,
        staffId,
        await actorOf(c, live.org_id),
        c.req.valid('json').chapter,
      ),
    );
  },
);

register(
  scanPracticeRoutes,
  'scanners',
  {
    method: 'get',
    path: '/kits/{sessionId}/staff/{staffId}/history',
    summary: 'Practice history',
    auth: READ,
    params: PracticeStaffParamSchema,
    response: PracticeHistorySchema,
  },
  async (c) => {
    const { sessionId, staffId } = c.req.valid('param');
    const { ctx, live } = await liveSession(c, sessionId, false);
    return c.json(await practiceHistory(ctx, live, staffId));
  },
);
