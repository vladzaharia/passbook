import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { CHECK_IN, kit, setupActionFixture } from './act-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { replayActorAt } from './batch-codes.ts';
import { hashOf, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const refuseOf = async (headers: Headers | Record<string, string>, code: string) => {
  const h = await hashOf(code);
  return (await rosterOf(headers as never)).entries.find((e) => e.h === h) as
    | { refuse?: string[] }
    | undefined;
};

describe('roster refuse', () => {
  it('with no set stored, entries carry no refuse', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const entry = await refuseOf(door.headers, pass.scanCode ?? '');
    expect(entry).toBeDefined();
    expect(entry).not.toHaveProperty('refuse');
  });

  it('the scanner layer lists the kinds it refuses', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { ...LIST, checkIn: { acceptedCodes: ['live', 'typed'] } },
    });
    expect((await refuseOf(door.headers, pass.scanCode ?? ''))?.refuse).toEqual([
      'secure-nfc',
      'basic-nfc',
      'print',
    ]);
  });

  it('the template layer lists the kinds it refuses', async () => {
    const tpl = await kit.scanTemplate('Sets', {
      actions: [CHECK_IN],
      acceptedCodes: ['live', 'secure-nfc', 'basic-nfc', 'typed'],
    });
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    expect((await refuseOf(door.headers, pass.scanCode ?? ''))?.refuse).toEqual(['print']);
  });

  it('the pass layer wins over the template, and an edit bumps the delta', async () => {
    const tpl = await kit.scanTemplate('Sets2', {
      actions: [CHECK_IN],
      acceptedCodes: ['live', 'typed'],
    });
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const h = await hashOf(pass.scanCode ?? '');
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await run(
      kit.env.DB,
      `INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)`,
      [pass.id, pass.orgId, JSON.stringify({ acceptedCodes: ['print'] }), kit.clock.now()],
    );
    const delta = (await (await kit.get(door.headers, `/roster?since=${since}`)).json()) as {
      entries: { h: string; refuse?: string[] }[];
    };
    const found = delta.entries.find((e) => e.h === h);
    expect(found?.refuse).toEqual(['live', 'secure-nfc', 'basic-nfc', 'typed']);
  });

  it('an empty scanner set refuses every kind', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { ...LIST, checkIn: { acceptedCodes: [] } },
    });
    expect((await refuseOf(door.headers, pass.scanCode ?? ''))?.refuse).toHaveLength(5);
  });
});

describe('replayActorAt', () => {
  const base = (over: Partial<ScanActor>) =>
    ({
      event: null,
      scanner: { updatedAt: 1000 },
      settings: { checkIn: { acceptedCodes: ['typed'], mode: 'single' } },
      ...over,
    }) as unknown as ScanActor;

  it('is the same actor when no door-side set changed after the read', () => {
    const a = base({});
    expect(replayActorAt(a, 2000)).toBe(a);
  });

  it('drops a scanner set edited after the read', () => {
    const replay = replayActorAt(base({}), 500);
    expect(replay.settings.checkIn).toEqual({ mode: 'single' });
  });

  it('drops an event set edited after the read', () => {
    const event = { acceptedCodes: ['typed'], updatedAt: 900 } as unknown as ScanActor['event'];
    const replay = replayActorAt(base({ event, settings: {} as never }), 500);
    expect(replay.event?.acceptedCodes).toBeNull();
  });
});
