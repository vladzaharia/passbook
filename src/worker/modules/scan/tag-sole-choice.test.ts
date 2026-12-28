import { afterEach, beforeAll, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { accessTemplate, makeDoor } from './access-test-fixtures.ts';
import { CHECK_IN, kit, MINUTE, setupActionFixture } from './act-test-fixtures.ts';
import { placeRow, scanAt, trackedZone, zoneDoor } from './occupancy-scan-test-fixtures.ts';
import {
  actTag,
  bindTag,
  holder,
  nextUid,
  ownedPass,
  resolveTag,
  tagsOn,
} from './tags-resolve-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(async () => {
  await setupActionFixture();
  await tagsOn();
});

afterEach(() => kit.clock.set(TEST_NOW));

async function single(templateId: string, input: Record<string, unknown> = {}) {
  const userId = await holder();
  const pass = await ownedPass(templateId, userId, input);
  const uid = nextUid();
  await bindTag(uid, pass, { userId });
  return { pass, uid, userId };
}

async function successes(passId: string) {
  return (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT count(*) AS n FROM scans WHERE pass_id = ? AND outcome = 'ok'",
      [passId],
    )
  )?.n;
}

it('requires staff confirmation for a single finite access pass and replays only one admission', async () => {
  const templateId = await accessTemplate();
  const desk = await kit.scanner({
    templateIds: [templateId],
    settings: { roleWithoutSignIn: 'desk', tags: { confirmBasic: 'none' } },
  });
  const { pass, uid } = await single(templateId, { plan: 'guest' });
  const expected = { kind: 'heads_up', reason: 'check_required' };
  expect(await resolveTag(desk.headers, uid)).toMatchObject(expected);
  expect(await actTag(desk.headers, uid, { actionId: 'check_in' })).toMatchObject(expected);
  expect(await successes(pass.id)).toBe(0);

  const stranger = await kit.scanPass(templateId, { plan: 'gold' });
  expect(
    await actTag(desk.headers, uid, { confirmed: true }, { passId: stranger.id }),
  ).toMatchObject({
    kind: 'refused',
    reason: 'not_found',
  });
  expect(await successes(pass.id)).toBe(0);

  const idempotencyKey = key();
  const request = { actionId: 'check_in', confirmed: true, idempotencyKey };
  const done = await actTag(desk.headers, uid, request, { passId: pass.id });
  expect(done).toMatchObject({ kind: 'ok', tag: { scope: 'user', count: 1 } });
  expect(await actTag(desk.headers, uid, request, { passId: pass.id })).toMatchObject({
    kind: 'ok',
    replay: true,
    scanId: done.scanId,
  });
  expect(await successes(pass.id)).toBe(1);
});

it('does not let an unattended door confirm a finite pass', async () => {
  const templateId = await accessTemplate();
  const door = await makeDoor([templateId], [], { tags: { confirmBasic: 'none' } });
  const { pass, uid } = await single(templateId, { plan: 'guest' });
  expect(await resolveTag(door.headers, uid)).toMatchObject({
    kind: 'heads_up',
    reason: 'check_required',
  });
  expect(await actTag(door.headers, uid, { actionId: 'check_in', confirmed: true })).toMatchObject({
    kind: 'heads_up',
    reason: 'check_required',
  });
  expect(await successes(pass.id)).toBe(0);
});

it('requires staff confirmation for a single event ticket', async () => {
  const templateId = await kit.scanTemplate('Single event ticket', {
    actions: [{ ...CHECK_IN, repeat: 'once' }],
  });
  const event = await kit.event({ templateIds: [templateId] });
  const desk = await kit.scanner({
    templateIds: [templateId],
    eventId: event.id,
    settings: { roleWithoutSignIn: 'desk', tags: { confirmBasic: 'none' } },
  });
  const { pass, uid } = await single(templateId);
  expect(await resolveTag(desk.headers, uid)).toMatchObject({
    kind: 'heads_up',
    reason: 'check_required',
  });
  expect(await actTag(desk.headers, uid, { actionId: 'check_in' })).toMatchObject({
    kind: 'heads_up',
    reason: 'check_required',
  });
  expect(await successes(pass.id)).toBe(0);
  expect(await actTag(desk.headers, uid, { actionId: 'check_in', confirmed: true })).toMatchObject({
    kind: 'ok',
    tag: { scope: 'user', count: 1 },
  });
  expect(await successes(pass.id)).toBe(1);
});

it.each([false, true])(
  'checks a new finite visit but never holds an exit (other pass %s)',
  async (other) => {
    const templateId = await accessTemplate();
    const zone = await trackedZone();
    const door = await zoneDoor(templateId, [zone], 'both');
    const { pass, uid, userId } = await single(templateId, { plan: 'guest' });
    if (other) await ownedPass(templateId, userId, { plan: 'gold' });
    expect((await scanAt(door, pass, 'in')).kind).toBe('ok');
    kit.clock.advance(121 * MINUTE);
    const again = await actTag(door.headers, uid, { actionId: 'check_in', direction: 'in' });
    expect(again).toMatchObject({ kind: 'heads_up', reason: 'check_required' });
    expect(await successes(pass.id)).toBe(1);
    const exit = await actTag(door.headers, uid, { actionId: 'check_in', direction: 'out' });
    expect(exit).toMatchObject({ kind: 'ok', occupancy: { direction: 'out', state: 'out' } });
    expect(await placeRow(pass.id, zone)).toMatchObject({ state: 'out' });
  },
);
