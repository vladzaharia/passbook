import { beforeAll, describe, expect, it } from 'vitest';
import { ProblemSchema } from '../../../shared/contracts/common.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { readMark } from './repo-rolling-marks.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const MIN = 60_000;

async function setup() {
  await f.policy('low');
  const { pass, staffId } = await f.person();
  const rolling = await seedRolling(f.kit, pass);
  return { pass, staffId, rolling, d: await f.device() };
}

/** A device that needs nobody signed in: a door read is the whole request. */
async function openDoor() {
  const rolling = await seedRolling(f.kit, (await f.person()).pass);
  return { rolling, d: await f.device({ settings: {} }) };
}

const doorRead = (d: Awaited<ReturnType<FlowKit['device']>>, code: string) =>
  f.post(d, '/actions', {
    idempotencyKey: key(),
    input: { code, method: 'camera' },
    clientTs: f.kit.clock.now(),
    actionId: 'check_in',
  });

describe('rolling codes as a credential', () => {
  it('signs a badge in and raises the mark; the same value is then used, the next step passes', async () => {
    const { pass, staffId, rolling, d } = await setup();
    const code = await rolling.code('G');
    const res = await f.badge(d, { code, method: 'camera' });
    expect(res.status).toBe(200);
    expect((await f.bound(d)).staff_id).toBe(staffId);
    expect(await readMark(f.db, pass.id, 'G')).toBe(rolling.stepAt('G', f.kit.clock.now()));

    const other = await f.device();
    const again = await f.badge(other, { code, method: 'camera' });
    expect(again.status).toBe(409);
    expect(ProblemSchema.parse(await again.json())).toMatchObject({ code: 'BADGE_CODE_USED' });
    expect((await f.bound(other)).staff_id).toBeNull();

    f.kit.clock.advance(10 * MIN);
    const next = await f.badge(other, { code: await rolling.code('G'), method: 'camera' });
    expect(next.status).toBe(200);
  });

  it('a door read of the step blocks a credential use of it', async () => {
    const { pass, rolling } = await setup();
    const d = await f.device({ settings: {} });
    const code = await rolling.code('G');
    expect((await doorRead(d, code)).status).toBe(200);
    expect(await readMark(f.db, pass.id, 'G')).toBe(rolling.stepAt('G', f.kit.clock.now()));
    const res = await f.badge(await f.device(), { code, method: 'camera' });
    expect(res.status).toBe(409);
    expect(ProblemSchema.parse(await res.json())).toMatchObject({ code: 'BADGE_CODE_USED' });
  });

  it('an access read never needs a new step: the door takes the same value twice', async () => {
    const { rolling, d } = await openDoor();
    const code = await rolling.code('A');
    expect((await doorRead(d, code)).status).toBe(200);
    expect((await doorRead(d, code)).status).toBe(200);
  });
});
