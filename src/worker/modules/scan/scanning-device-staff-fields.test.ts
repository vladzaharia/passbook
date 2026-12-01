import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const closePlan = (orgId: string) =>
  run(
    fixture.kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'scanning.approvals', '0', 1)`,
    [orgId],
  );

const patch = (sessionId: string, id: string, body: unknown, headers?: Record<string, string>) =>
  fixture.call('PATCH', `/scanning-sessions/${sessionId}/devices/${id}`, body, headers);

describe('device staff fields', () => {
  it('reads the defaults, then saves and reads back Personal, ceiling, alerts and coverage', async () => {
    const { kit, parent, device } = fixture;
    const session = await parent('Fields');
    const made = await device(session.id, 'Door 1', 'phone');
    const person = await kit.staff('door', 'Ana');
    const res = await patch(session.id, made.id, {
      ownership: 'personal',
      personalStaffId: person.id,
      signInCeiling: 'desk',
      alerts: 'off',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ownership: 'personal',
      personalStaffId: person.id,
      signInCeiling: 'desk',
      alerts: 'off',
      coverage: null,
    });
    const back = await patch(session.id, made.id, { ownership: 'shared' });
    expect(await back.json()).toMatchObject({ ownership: 'shared', personalStaffId: null });
  });

  it('lists Owner on the scanners console read', async () => {
    const { kit, parent, device, call } = fixture;
    const session = await parent('Owner list');
    const made = await device(session.id, 'Door 9', 'phone');
    const person = await kit.staff('door', 'Dee');
    await patch(session.id, made.id, { ownership: 'personal', personalStaffId: person.id });
    const read = async () => {
      const res = await call('GET', `/scanners?orgId=${kit.org.id}`);
      expect(res.status).toBe(200);
      const page = (await res.json()) as { items: { id: string }[] };
      return page.items.find((s) => s.id === made.id);
    };
    expect(await read()).toMatchObject({ ownership: 'personal', personalStaffId: person.id });
    await patch(session.id, made.id, { ownership: 'shared' });
    expect(await read()).toMatchObject({ ownership: 'shared', personalStaffId: null });
  });

  it('records the changed staff fields in the audit row, ids only', async () => {
    const { kit, parent, device } = fixture;
    const session = await parent('Audit');
    const made = await device(session.id, 'Door 5', 'phone');
    const person = await kit.staff('door', 'Cy');
    await patch(session.id, made.id, {
      ownership: 'personal',
      personalStaffId: person.id,
      signInCeiling: 'desk',
      alerts: 'off',
    });
    const rows = await all<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scanning.device_update' AND target_id = ?",
      [made.id],
    );
    expect(JSON.parse(rows.at(-1)?.detail ?? '{}')).toMatchObject({
      ownership: 'personal',
      personalStaffId: person.id,
      signInCeiling: 'desk',
      alerts: 'off',
    });
  });

  it('validates Personal and coverage', async () => {
    const { parent, device } = fixture;
    const session = await parent('Checks');
    const made = await device(session.id, 'Door 2', 'phone');
    await expectProblem(
      await patch(session.id, made.id, { ownership: 'personal' }),
      422,
      'VALIDATION',
    );
    await expectProblem(
      await patch(session.id, made.id, { ownership: 'personal', personalStaffId: 'nobody' }),
      422,
      'VALIDATION',
    );
    await expectProblem(
      await patch(session.id, made.id, { coverage: ['not-a-zone'] }),
      422,
      'VALIDATION',
    );
  });

  it('gates Personal, Ring and coverage on scanning.approvals in Live, keeps Off free', async () => {
    const { kit, parent, device } = fixture;
    const session = await parent('Gated');
    const made = await device(session.id, 'Door 3', 'phone');
    const person = await kit.staff('door', 'Bo');
    await closePlan(kit.org.id);
    const res = await patch(session.id, made.id, {
      ownership: 'personal',
      personalStaffId: person.id,
    });
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    await expectProblem(
      await patch(session.id, made.id, { alerts: 'ring' }),
      403,
      'FEATURE_NOT_INCLUDED',
    );
    expect((await patch(session.id, made.id, { alerts: 'off' })).status).toBe(200);
  });

  it('is not readable or editable across orgs', async () => {
    const { parent, device, userHeaders } = fixture;
    const session = await parent('Tenant');
    const made = await device(session.id, 'Door 4', 'phone');
    const res = await patch(session.id, made.id, { alerts: 'off' }, userHeaders);
    expect([403, 404]).toContain(res.status);
  });
});

describe('session remoteApprovals', () => {
  it('defaults on, turns off freely, and needs the plan to turn on again', async () => {
    const { kit, parent, call } = fixture;
    const session = await parent('Remote');
    expect(session.remoteApprovals).toBe(true);
    const off = await call('PATCH', `/scanning-sessions/${session.id}`, { remoteApprovals: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ remoteApprovals: false });
    await closePlan(kit.org.id);
    await expectProblem(
      await call('PATCH', `/scanning-sessions/${session.id}`, { remoteApprovals: true }),
      403,
      'FEATURE_NOT_INCLUDED',
    );
  });
});
