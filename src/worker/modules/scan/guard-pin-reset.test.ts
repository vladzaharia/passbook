import { expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { pinResetExempt } from './guard-pin-reset.ts';

it('lets only the session, PIN, sign-out and device routes through a required PIN reset', () => {
  const app = createApp({ stores: fakeAuth().stores });
  const exempt = [
    ...new Set(
      app.routes
        .filter((r) => r.method !== 'ALL' && pinResetExempt(r.method, r.path))
        .map((r) => `${r.method} ${r.path}`),
    ),
  ].sort();
  expect(exempt).toEqual([
    'DELETE /api/v1/scan/staff',
    'GET /api/v1/scan/branding/logo',
    'GET /api/v1/scan/session',
    'GET /api/v1/session',
    'POST /api/v1/scan/device',
    'POST /api/v1/scan/staff',
    'POST /api/v1/scan/staff/pin',
    'POST /api/v1/scan/unpair',
  ]);
});
