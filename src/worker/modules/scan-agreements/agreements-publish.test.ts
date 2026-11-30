import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import type { Agreement } from '../../../shared/contracts/scan-agreements.ts';
import { all, first } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
const db = () => fixture.kit.env.DB;
const call = (method: string, path: string, body?: unknown) => fixture.call(method, path, body);

beforeAll(() => fixture.setup());

async function drafted() {
  const res = await call('POST', `/scan-agreements?orgId=${fixture.kit.org.id}`, {
    kind: 'waiver',
    title: 'Waiver',
  });
  const a = (await res.json()) as Agreement;
  const v = await call('POST', `/scan-agreements/${a.id}/versions`, { title: 'T', body: 'b' });
  expect(v.status).toBe(201);
  return a;
}
const publish = (id: string) => call('POST', `/scan-agreements/${id}/versions/1/publish`);
const actions = async (id: string) =>
  (
    await all<{ action: string }>(
      db(),
      "SELECT action FROM audit_log WHERE target_id = ? AND target_type = 'scan_agreement' ORDER BY id",
      [id],
    )
  ).map((r) => r.action);
const touched = async (id: string) =>
  (
    await first<{ updated_at: number }>(
      db(),
      'SELECT updated_at FROM scan_agreements WHERE id = ?',
      [id],
    )
  )?.updated_at;

describe('agreements: publish', () => {
  it('publishing a published version returns the agreement and changes nothing', async () => {
    const a = await drafted();
    const first = await publish(a.id);
    expect(first.status).toBe(200);
    const at = await touched(a.id);
    fixture.kit.clock.advance(5000);
    const again = await publish(a.id);
    expect(again.status).toBe(200);
    expect(((await again.json()) as Agreement).current?.version).toBe(1);
    expect(await touched(a.id)).toBe(at);
    expect((await actions(a.id)).filter((x) => x === 'scan_agreement.publish')).toHaveLength(1);
  });

  it('two concurrent publishes both succeed and publish once', async () => {
    const a = await drafted();
    const [x, y] = await Promise.all([publish(a.id), publish(a.id)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect((await actions(a.id)).filter((n) => n === 'scan_agreement.publish')).toHaveLength(1);
  });

  it('edit and add-version audit under distinct actions', async () => {
    const a = await drafted();
    expect(
      (await call('PATCH', `/scan-agreements/${a.id}/versions/1`, { title: 'T2', body: 'c' }))
        .status,
    ).toBe(200);
    expect(await actions(a.id)).toEqual([
      'scan_agreement.create',
      'scan_agreement.version_add',
      'scan_agreement.version_edit',
    ]);
  });

  it('lists the versions of an unknown agreement as 404', async () => {
    await expectProblem(
      await call('GET', `/scan-agreements/${fixture.kit.fx.ids.id()}/versions`),
      404,
      'AGREEMENT_NOT_FOUND',
    );
  });
});
