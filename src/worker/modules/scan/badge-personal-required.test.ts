import { expect, it } from 'vitest';
import { flowKit } from './badge-flow-test-fixtures.ts';

it('tightens badge sign-in to a personal PIN without weakening ordinary sign-in', async () => {
  const f = await flowKit();
  await f.policy('low');
  const person = await f.person('482913');
  const scanner = await f.device();
  const challenge = await f.post(scanner, '/staff/badge', {
    read: person.read,
    requirePersonalPin: true,
  });
  expect(challenge.status).toBe(401);
  const body = (await challenge.json()) as { code: string; challenge: string };
  expect(body.code).toBe('BADGE_PIN_REQUIRED');
  expect((await f.badgePin(scanner, body.challenge, '000000')).status).toBe(400);
  expect((await f.badgePin(scanner, body.challenge, '482913')).status).toBe(200);
  const noPin = await f.person();
  const other = await f.device();
  expect(
    (await f.post(other, '/staff/badge', { read: noPin.read, requirePersonalPin: true })).status,
  ).toBe(403);
  const ordinary = await f.device();
  expect((await f.badge(ordinary, noPin.read)).status).toBe(200);
});
