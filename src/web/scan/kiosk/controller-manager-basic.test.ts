import { expect, it } from 'vitest';
import { now, setup, tag } from './manager-test-fixture.ts';

it('keeps Basic reads inside the armed manager screen and out of guest state', async () => {
  const f = setup();
  await f.open();
  await f.pin();
  const epoch = f.controller.getState().epoch;
  const basic = { uid: tag.uid, source: tag.source, tech: tag.tech };
  f.manager.reserve.mockImplementationOnce(async ({ idempotencyKey }) => ({
    actionId: 'entry',
    idempotencyKey,
    basic: { uid: tag.uid },
    expiresAt: now,
  }));
  f.controller.dispatch({ type: 'managerTap', epoch, tag: basic });
  await f.clock.advance(0);
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'choices' });
  f.controller.dispatch({ type: 'managerAction', epoch, action: 'card' });
  await f.clock.advance(0);
  f.manager.card.reserve.mockImplementationOnce(async ({ idempotencyKey }) => ({
    actionId: 'entry',
    idempotencyKey,
    basic: { uid: tag.uid },
    expiresAt: now,
  }));
  f.controller.dispatch({ type: 'managerTap', epoch, tag: basic });
  await f.clock.advance(0);
  expect(f.controller.getState().screen).toMatchObject({ s: 'manager', step: 'form' });
  expect(JSON.stringify(f.controller.getState())).not.toContain(tag.uid);
  expect(f.manager.admit).not.toHaveBeenCalled();
  f.controller.stop();
});
