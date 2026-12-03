import {
  IdParamSchema,
  SecurityNoticeResultSchema,
  SecurityNoticeSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { adminOf } from './routes-platform.ts';
import { sendSecurityNotice } from './security-notice.ts';

/** Mount at /api/v1/platform. A person's call, never a key's: it speaks to a tenant in PassBook's name. */
export const platformSecurityNoticeRoutes = createRouter();

register(
  platformSecurityNoticeRoutes,
  'orgs',
  {
    method: 'post',
    path: '/orgs/{id}/security-notice',
    summary: "Email an organization's admins a security notice",
    params: IdParamSchema,
    body: SecurityNoticeSchema,
    response: SecurityNoticeResultSchema,
    auth: { platform: 'platform:orgs', stepUp: { maxAgeSec: STEP_UP_SECONDS } },
  },
  async (c) => {
    const admin = adminOf(c);
    await enforceRateLimit(c.env, 'RL_REFRESH', `security-notice:${admin.userId}`);
    return c.json(
      await sendSecurityNotice(
        serviceContext(c),
        requestActor(c),
        c.req.valid('param').id,
        c.req.valid('json'),
      ),
    );
  },
);
