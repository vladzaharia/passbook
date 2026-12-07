import { describe, expect, it } from 'vitest';
import { setupStaffAdminTestKit, WireStaffSchema } from './staff-admin-test-fixtures.ts';

const staffAdmin = setupStaffAdminTestKit();
const { create, itemPath, list, send } = staffAdmin;

describe('staff identify flag', () => {
  it('is false by default and set on create', async () => {
    await create('Plain');
    const res = await send('POST', '', {
      orgId: staffAdmin.orgId,
      name: 'Looker',
      role: 'door',
      identify: true,
    });
    expect(res.status).toBe(201);
    const people = await list();
    expect(people.find((p) => p.name === 'Plain')?.identify).toBe(false);
    expect(people.find((p) => p.name === 'Looker')?.identify).toBe(true);
  });

  it('changes by patch, shows in the item and audits the field', async () => {
    const made = await create('Jordan');
    const res = await send('PATCH', itemPath(made.staff.id), { identify: true });
    expect(res.status).toBe(200);
    const one = WireStaffSchema.parse(await (await send('GET', itemPath(made.staff.id))).json());
    expect(one.identify).toBe(true);
    const row = await staffAdmin.env.DB.prepare(
      "SELECT detail FROM audit_log WHERE action = 'scan_staff.update' AND target_id = ?",
    )
      .bind(made.staff.id)
      .first<{ detail: string }>();
    expect(JSON.parse(row?.detail ?? '{}').fields).toContain('identify');
  });
});
