import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const patch = (sessionId: string, id: string, body: unknown, headers?: Record<string, string>) =>
  fixture.call('PATCH', `/scanning-sessions/${sessionId}/devices/${id}`, body, headers);

describe('device input pin', () => {
  it('reads auto, saves touch and keys, and reads them back', async () => {
    const { parent, device, call } = fixture;
    const session = await parent('Input');
    const made = await device(session.id, 'Console 1', 'operator');
    expect(made).toMatchObject({ input: 'auto' });
    for (const input of ['touch', 'keys', 'auto'] as const) {
      const res = await patch(session.id, made.id, { input });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ input });
    }
    await patch(session.id, made.id, { input: 'touch' });
    const detail = (await (await call('GET', `/scanning-sessions/${session.id}`)).json()) as {
      devices: { id: string }[];
    };
    expect(detail.devices.find((d) => d.id === made.id)).toMatchObject({
      input: 'touch',
    });
    const kept = await patch(session.id, made.id, { name: 'Console 1b' });
    expect(await kept.json()).toMatchObject({ input: 'touch' });
  });

  it('refuses an unknown value, a screen and another org', async () => {
    const { parent, device, call, userHeaders } = fixture;
    const session = await parent('Input checks');
    const made = await device(session.id, 'Console 2', 'operator');
    await expectProblem(await patch(session.id, made.id, { input: 'mouse' }), 422, 'VALIDATION');
    const screen = (await (
      await call('POST', `/scanning-sessions/${session.id}/devices`, { deviceRole: 'customer' })
    ).json()) as { id: string };
    await expectProblem(
      await patch(session.id, screen.id, { input: 'touch' }),
      422,
      'DEVICE_KIND_FIXED',
    );
    expect([403, 404]).toContain(
      (await patch(session.id, made.id, { input: 'keys' }, userHeaders)).status,
    );
  });

  it('records the change in the audit row', async () => {
    const { kit, parent, device } = fixture;
    const session = await parent('Input audit');
    const made = await device(session.id, 'Console 3', 'operator');
    await patch(session.id, made.id, { input: 'keys' });
    const rows = await all<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scanning.device_update' AND target_id = ?",
      [made.id],
    );
    expect(JSON.parse(rows.at(-1)?.detail ?? '{}')).toMatchObject({ input: 'keys' });
  });
});
