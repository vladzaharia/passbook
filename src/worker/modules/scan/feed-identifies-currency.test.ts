import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import {
  admin,
  fake,
  get,
  kit,
  privatePass,
  setupPrivacyKit,
  templateId,
} from './console-privacy-test-fixtures.ts';

setupPrivacyKit();

type Item = {
  id: string;
  passId: string | null;
  passTitle: string | null;
  templateName: string | null;
};

async function identifyRow() {
  const staff = await kit.staff('manager');
  const scanner = await kit.scanner({ templateIds: [templateId], staffId: staff.id });
  const pass = await privatePass();
  const id = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scan_identifies (id, org_id, mode, scanner_id, actor_key, pass_id, template_id,
       outcome, via, idempotency_key, at) VALUES (?, ?, 'live', ?, ?, ?, ?, 'identified', 'lookup', ?, ?)`,
    [
      id,
      kit.org.id,
      scanner.id,
      `scanner:${scanner.id}`,
      pass.id,
      templateId,
      kit.fx.ids.id(),
      kit.clock.advance(1000),
    ],
  );
  const read = async (headers: Record<string, string> = admin) => {
    const res = await get(`?orgId=${kit.org.id}&kind=identify`, headers);
    expect(res.status, await res.clone().text()).toBe(200);
    const { items } = (await res.json()) as { items: Item[] };
    return items.find((i) => i.id === id);
  };
  return { pass, read, id };
}

type Change = { sql: string; params: unknown[] };
const CASES: Array<[string, (passId: string) => Change[]]> = [
  [
    'the pass is removed',
    (p) => [{ sql: 'UPDATE passes SET removed_at = 1 WHERE id = ?', params: [p] }],
  ],
  [
    'the pass is voided',
    (p) => [{ sql: "UPDATE passes SET status = 'voided' WHERE id = ?", params: [p] }],
  ],
  [
    'the template is deleted',
    () => [{ sql: "UPDATE templates SET status = 'deleted' WHERE id = ?", params: [templateId] }],
  ],
  [
    'the connection is disabled',
    (p) => [
      {
        sql: `INSERT INTO connections (id, org_id, connector_type, name, enabled, created_at, updated_at)
          VALUES ('conn-off', ?, 'manual', 'Off', 0, 1, 1)`,
        params: [kit.org.id],
      },
      { sql: "UPDATE passes SET connection_id = 'conn-off' WHERE id = ?", params: [p] },
    ],
  ],
  [
    'the wallet snapshot check fails',
    (p) => [{ sql: 'DELETE FROM pass_versions WHERE pass_id = ?', params: [p] }],
  ],
];

describe('identify rows of a pass that is no longer current', () => {
  it.each(CASES)('hide the pass and template when %s', async (_name, change) => {
    const { pass, read } = await identifyRow();
    const before = await read();
    expect(before).toMatchObject({ passId: pass.id });
    expect(before?.templateName).toBeTruthy();
    for (const { sql, params } of change(pass.id)) await run(kit.env.DB, sql, params as never[]);
    const after = await read();
    expect(after).toMatchObject({ passId: null, passTitle: null, templateName: null });
  });

  it('shows nothing of the pass when the org is not active', async () => {
    const { read } = await identifyRow();
    await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]);
    const after = await read();
    expect(after?.passId ?? null).toBeNull();
    expect(after?.passTitle ?? null).toBeNull();
    expect(after?.templateName ?? null).toBeNull();
  });

  it('gives an API key no pass id once the pass is not current', async () => {
    const { pass, read } = await identifyRow();
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
    expect((await read(key))?.passId).toBe(pass.id);
    await run(kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [pass.id]);
    expect((await read(key))?.passId).toBeNull();
    const byPass = await get(`?kind=identify&passId=${pass.id}`, key);
    expect(((await byPass.json()) as { items: Item[] }).items).toEqual([]);
  });
});
