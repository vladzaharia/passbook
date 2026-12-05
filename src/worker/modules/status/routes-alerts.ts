import { OkSchema } from '../../../shared/contracts/common.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { sendTestAlert } from './alerts.ts';

/** Mount at /api/v1/platform. A person's call (a key gets PERSON_REQUIRED): it mails every platform admin. */
export const alertsPlatformRoutes = createRouter();

register(
  alertsPlatformRoutes,
  'status',
  {
    method: 'post',
    path: '/alerts/test',
    summary: 'Send a test alert to the alert recipients',
    response: OkSchema,
    auth: { platform: 'platform:status', stepUp: { maxAgeSec: STEP_UP_SECONDS } },
    codes: ['ALERTS_UNAVAILABLE', 'ALERTS_SYNC_FAILED'],
  },
  async (c) => {
    await sendTestAlert(serviceContext(c), requestActor(c));
    return c.json({ ok: true as const });
  },
);
