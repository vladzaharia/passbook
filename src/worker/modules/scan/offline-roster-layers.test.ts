import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { hashOf, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import type { RosterRow } from './repo-roster.ts';
import { rosterRefuseOf } from './roster-refuse.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

type Entries = { entries: { h: string; refuse?: string[] }[] };
const rosterAt = async (headers: Record<string, string>, since?: number) =>
  (await (
    await kit.get(headers, since === undefined ? '/roster' : `/roster?since=${since}`)
  ).json()) as Entries;
const find = async (headers: Record<string, string>, code: string, since?: number) => {
  const h = await hashOf(code);
  return (await rosterAt(headers, since)).entries.find((e) => e.h === h);
};

const setOrg = async (value: string[]) => {
  clearSettingsCache(kit.env.DB);
  await run(
    kit.env.DB,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.acceptedCodes', ?, ?)
     ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [`org:${kit.org.id}`, JSON.stringify(value), kit.clock.now()],
  );
  clearSettingsCache(kit.env.DB);
};
const clearOrg = async () => {
  await run(kit.env.DB, `DELETE FROM settings WHERE scope = ? AND key = 'scan.acceptedCodes'`, [
    `org:${kit.org.id}`,
  ]);
  clearSettingsCache(kit.env.DB);
};
const setEvent = (id: string, codes: string[] | null) =>
  run(kit.env.DB, `UPDATE scan_events SET accepted_codes = ? WHERE id = ?`, [
    codes ? JSON.stringify(codes) : null,
    id,
  ]);

describe('roster refuse layers', () => {
  it('the org default refuses when nothing more specific is set', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    await setOrg(['live', 'typed']);
    try {
      expect((await find(door.headers, codeOf(pass).code))?.refuse).toEqual([
        'secure-nfc',
        'basic-nfc',
        'print',
      ]);
    } finally {
      await clearOrg();
    }
  });

  it('the scanner set replaces the org default', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { ...LIST, checkIn: { acceptedCodes: ['print'] } },
    });
    await setOrg(['live']);
    try {
      expect((await find(door.headers, codeOf(pass).code))?.refuse).toEqual([
        'live',
        'secure-nfc',
        'basic-nfc',
        'typed',
      ]);
    } finally {
      await clearOrg();
    }
  });

  it('the event layer binds the door of a single event', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const event = await kit.event({ templateIds: [tpl] });
    await setEvent(event.id, ['live', 'typed']);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST, eventId: event.id });
    expect((await find(door.headers, codeOf(pass).code))?.refuse).toEqual([
      'secure-nfc',
      'basic-nfc',
      'print',
    ]);
  });

  it('a multi-event door uses the admitting open event', async () => {
    const row = {
      template_id: 'tpl',
      personalization: '{}',
      template_codes: null,
      pass_codes: null,
    } as unknown as RosterRow;
    const scope = (id: string, codes: string[], opensAt: number, closesAt: number) => ({
      templateIds: ['tpl'],
      event: {
        id,
        orgId: kit.org.id,
        mode: 'live',
        archivedAt: null,
        matchInput: null,
        matchValues: null,
        acceptedCodes: codes,
        opensAt,
        closesAt,
      },
    });
    const actor = {
      orgId: kit.org.id,
      mode: 'live',
      settings: {},
      entryTemplateIds: [],
      events: [
        scope('closed', ['print'], 0, 10),
        scope('open', ['live', 'typed'], 0, kit.clock.now() + 1000),
      ],
    } as unknown as ScanActor;
    const refuse = await rosterRefuseOf(
      createServiceContext(kit.env, { clock: kit.clock }),
      actor,
      kit.clock.now(),
    );
    expect(refuse(row)).toEqual(['secure-nfc', 'basic-nfc', 'print']);
  });

  it('the scanner set and the pass set intersect', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    await run(
      kit.env.DB,
      `INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)`,
      [pass.id, pass.orgId, JSON.stringify({ acceptedCodes: ['live', 'typed'] }), kit.clock.now()],
    );
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { ...LIST, checkIn: { acceptedCodes: ['typed', 'print'] } },
    });
    expect((await find(door.headers, codeOf(pass).code))?.refuse).toEqual([
      'live',
      'secure-nfc',
      'basic-nfc',
      'print',
    ]);
  });

  it('an empty intersection refuses every kind', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    await run(
      kit.env.DB,
      `INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)`,
      [pass.id, pass.orgId, JSON.stringify({ acceptedCodes: ['live'] }), kit.clock.now()],
    );
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { ...LIST, checkIn: { acceptedCodes: ['typed'] } },
    });
    expect((await find(door.headers, codeOf(pass).code))?.refuse).toHaveLength(5);
  });
});

describe('roster delta on layer changes', () => {
  it('an org default change resends every entry', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await setOrg(['typed']);
    try {
      const entry = await find(door.headers, codeOf(pass).code, since);
      expect(entry?.refuse).toEqual(['live', 'secure-nfc', 'basic-nfc', 'print']);
    } finally {
      await clearOrg();
    }
  });

  it('an event window change resends the entries it admits', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const event = await kit.event({ templateIds: [tpl] });
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST, eventId: event.id });
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    await run(kit.env.DB, `UPDATE scan_events SET opens_at = ? WHERE id = ?`, [
      since + 500,
      event.id,
    ]);
    expect(await find(door.headers, codeOf(pass).code, since)).toBeDefined();
  });
});
