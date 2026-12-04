import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff, TEST_NOW } from '../../../../test/helpers/index.ts';
import { PassEventSchema } from '../../../shared/contracts/events.ts';
import { all, run } from '../../platform/db.ts';
import { toEventDto } from '../events/service.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);
const BOUNDARY = Math.ceil(TEST_NOW / 1_800_000) * 1_800_000;
const NOW = BOUNDARY + 30_000;
afterEach(() => kit.clock.set(TEST_NOW));

type Row = { kind: string; data: string };
const scanned = (passId: string) =>
  all<Row>(
    kit.env.DB,
    "SELECT kind, data FROM pass_events WHERE pass_id = ? AND kind LIKE 'scan.%' ORDER BY at, rowid",
    [passId],
  );
const lastData = async (passId: string) => {
  const found = await scanned(passId);
  return JSON.parse(found[found.length - 1]?.data ?? '{}') as Record<string, unknown>;
};

async function printOf(pass: Pass): Promise<string> {
  const id = kit.fx.ids.id();
  const code = await printCodeOf(kit.env, {
    id,
    passId: pass.id,
    orgId: pass.orgId,
    mode: pass.mode,
  });
  const hash = await printCodeRef(kit.env, pass.orgId, pass.mode, code);
  await run(
    kit.env.DB,
    `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'test', 1)`,
    [id, pass.id, pass.orgId, pass.mode, hash, id.replace(/-/g, '').slice(0, 32)],
  );
  return code;
}

describe('how a scan was presented', () => {
  it('a scan code records static, with no PIN and no unverified flag', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    expect((await out(await act(door.headers, codeOf(pass)))).kind).toBe('ok');
    expect(await lastData(pass.id)).toMatchObject({ factor: 'static', pinKind: null });
    expect(await lastData(pass.id)).not.toHaveProperty('unverified');
  });

  it('a rolling value records rolling', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    kit.clock.set(NOW);
    const code = await rolling.code('G', NOW);
    await act(door.headers, { code, method: 'camera' });
    expect(await lastData(pass.id)).toMatchObject({ factor: 'rolling', pinKind: null });
  });

  it('a print code records printed', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const code = await printOf(pass);
    await act(door.headers, { code, method: 'camera' });
    expect(await lastData(pass.id)).toMatchObject({ factor: 'printed' });
  });

  it('an offline rolling read records static and unverified', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    kit.clock.set(NOW + 30_000);
    const code = await rolling.code('G', NOW);
    await batchOf(await batch(door.headers, [item(code, { clientTs: NOW })]));
    expect(await lastData(pass.id)).toMatchObject({
      factor: 'static',
      pinKind: null,
      unverified: true,
    });
  });

  it('a PIN approval records the staff PIN kind and the DTO carries all three', async () => {
    const tpl = await kit.scanTemplate('Approve', {
      actions: [
        { id: 'add', label: 'Add', kind: 'add', input: 'balance', repeat: 'always', amount: 1 },
      ],
    });
    const door = await kit.scanner({ templateIds: [tpl], settings: {} });
    const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: '424201' });
    const pass = await kit.scanPass(tpl, { balance: 0 });
    const res = await act(door.headers, codeOf(pass), {
      actionId: 'add',
      approval: { pin: boss.pin },
    });
    expect((await out(res)).kind).toBe('ok');
    const stored = await scanned(pass.id);
    const row = stored[stored.length - 1];
    expect(JSON.parse(row?.data ?? '{}')).toMatchObject({ factor: 'static', pinKind: 'staff' });
    const dto = toEventDto({
      id: 'e1',
      pass_id: pass.id,
      mode: 'live',
      kind: 'scan.checked_in',
      device: null,
      actor_type: 'scanner',
      actor_id: 'sc1',
      at: 1,
      data: row?.data ?? '{}',
    } as never);
    expect(PassEventSchema.parse(dto)).toMatchObject({ factor: 'static', pinKind: 'staff' });
    expect(dto).not.toHaveProperty('unverified');
  });

  it('stores no code, PIN or tag id', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const code = await printOf(pass);
    await act(door.headers, { code, method: 'camera' });
    const raw = (await scanned(pass.id)).map((r) => r.data).join('');
    expect(raw).not.toContain(code);
    expect(raw).not.toContain(pass.scanCode ?? 'no-scan-code');
    expect(Object.keys(JSON.parse(raw))).not.toContainEqual(expect.stringMatching(/credential/i));
  });
});
