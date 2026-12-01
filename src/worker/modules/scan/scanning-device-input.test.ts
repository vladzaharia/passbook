import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeUser } from '../../../../test/helpers/index.ts';
import { all } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const patch = (sessionId: string, id: string, body: unknown, headers?: Record<string, string>) =>
  fixture.call('PATCH', `/scanning-sessions/${sessionId}/devices/${id}`, body, headers);

describe('device input pin', () => {
  it('reaches the scanner through its own session', async () => {
    const { parent, device, call } = fixture;
    const session = await parent('Input session');
    const made = await device(session.id, 'Console 0', 'operator');
    const headers = await fixture.pair(made.pairing?.code ?? '');
    const read = async () =>
      (
        (await (await call('GET', '/scan/session', undefined, headers)).json()) as {
          workspace?: { device?: { input?: string } };
        }
      ).workspace?.device?.input;
    expect(await read()).toBe('auto');
    await patch(session.id, made.id, { input: 'touch' });
    expect(await read()).toBe('touch');
  });

  it('a device made with an input starts pinned', async () => {
    const { parent, call } = fixture;
    const session = await parent('Input create');
    const res = await call('POST', `/scanning-sessions/${session.id}/devices`, {
      surface: 'operator',
      input: 'keys',
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ input: 'keys' });
  });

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
    const { parent, device, call, kit, fake } = fixture;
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
    const user = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, user.id, ['pass_operator']);
    const operator = fake.session({ userId: user.id, roles: ['user'] });
    expect((await patch(session.id, made.id, { input: 'keys' }, operator)).status).toBe(403);
    await expectProblem(
      await call('POST', `/scanning-sessions/${session.id}/devices`, {
        deviceRole: 'customer',
        input: 'keys',
      }),
      422,
      'VALIDATION',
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
