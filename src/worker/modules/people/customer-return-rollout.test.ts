import { expect, it } from 'vitest';
import {
  CustomerReviewResultSchema,
  CustomerVisitNoticeSchema,
} from '../../../shared/contracts/profile-customer.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';

async function waiting() {
  const f = await fixture(true, true);
  const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (step.step !== 'review') throw new Error('No review');
  const response = await f.kit.post(
    f.scanner.headers,
    `/profile-checks/${step.request.attemptId}/customer`,
    {
      operation: 'handoff',
      termsDigest: step.request.termsDigest,
    },
  );
  const handoff = CustomerReviewResultSchema.parse(await response.json());
  if (handoff.step !== 'private') throw new Error('No handoff');
  const app = createApp({
    clock: f.ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(f.ctx.env, f.ctx.clock) },
  });
  const send = (path: string, body: object, requestKey = key()) =>
    app.request(
      `https://wallet.test/api/v1/me/profile/sharing/visit/${path}`,
      {
        method: 'POST',
        headers: {
          ...f.owner.headers,
          'content-type': 'application/json',
          'idempotency-key': requestKey,
        },
        body: JSON.stringify(body),
      },
      f.ctx.env,
    );
  const site = await first<{ session_id: string }>(
    f.db,
    'SELECT session_id FROM scanning_devices WHERE scanner_id=?',
    [f.scanner.id],
  );
  if (!site) throw new Error('No session');
  f.kit.env.PROFILE_TEST_ORG_IDS = f.pass.orgId;
  f.kit.env.PROFILE_TEST_SESSION_IDS = site.session_id;
  const token = { locator: handoff.locator };
  const notice = CustomerVisitNoticeSchema.parse(
    await (await send('preview', token)).json(),
  ).notice;
  const body = {
    ...token,
    expectedRevision: notice.revision,
    noticeDigest: notice.noticeDigest,
    operation: 'accept',
  };
  return { ...f, send, token, body };
}

it('closes a waiting visit to preview and new acceptance after its session leaves the cohort, while allowing decline', async () => {
  const f = await waiting();
  f.kit.env.PROFILE_TEST_SESSION_IDS = f.ctx.ids.id();
  expect((await f.send('preview', f.token)).status).toBe(404);
  expect((await f.send('decision', f.body)).status).toBe(404);
  expect(
    await first(f.db, 'SELECT COUNT(*) n FROM profile_decisions WHERE request_id=?', [
      f.request.id,
    ]),
  ).toEqual({ n: 0 });
  expect((await f.send('decision', { ...f.body, operation: 'decline' })).status).toBe(200);
});

it('acknowledges the same accepted decision after the session leaves the cohort', async () => {
  const f = await waiting();
  const requestKey = key();
  const accepted = await f.send('decision', f.body, requestKey);
  expect(accepted.status).toBe(200);
  const result = await accepted.json();
  f.kit.env.PROFILE_TEST_SESSION_IDS = f.ctx.ids.id();
  const replay = await f.send('decision', f.body, requestKey);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual(result);
});
