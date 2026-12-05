import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const path = (id: string) => `/scanning-sessions/${id}/require-practice`;
const stored = (id: string) =>
  first<{ require_practice: string }>(
    fixture.kit.env.DB,
    'SELECT require_practice FROM scanning_sessions WHERE id = ?',
    [id],
  );

describe('PUT /scanning-sessions/{id}/require-practice', () => {
  it('sets the setting, defaults to offer, audits the change and ignores a repeat', async () => {
    const { call, parent, kit } = fixture;
    const made = await parent('Practice gate');
    expect((await stored(made.id))?.require_practice).toBe('offer');
    const res = await call('PUT', path(made.id), { requirePractice: 'required' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requirePractice: 'required' });
    expect((await stored(made.id))?.require_practice).toBe('required');
    expect((await call('PUT', path(made.id), { requirePractice: 'required' })).status).toBe(200);
    const rows = await all<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scanning.session_require_practice' AND target_id = ?",
      [made.id],
    );
    expect(rows.map((r) => JSON.parse(r.detail))).toEqual([{ from: 'offer', to: 'required' }]);
    const back = await call('PUT', path(made.id), { requirePractice: 'off' });
    expect(back.status).toBe(200);
    expect((await stored(made.id))?.require_practice).toBe('off');
  });

  it('refuses a value outside off, offer and required', async () => {
    const { call, parent } = fixture;
    const made = await parent('Practice bad value');
    expect((await call('PUT', path(made.id), { requirePractice: 'always' })).status).toBe(422);
    expect((await stored(made.id))?.require_practice).toBe('offer');
  });

  it('refuses a user without the scanning role and an API key, and changes nothing', async () => {
    const { call, parent, fake } = fixture;
    const made = await parent('Practice authority');
    const plain = await call('PUT', path(made.id), { requirePractice: 'required' }, fake.user());
    expect([401, 403, 404]).toContain(plain.status);
    const key = await call(
      'PUT',
      path(made.id),
      { requirePractice: 'required' },
      fake.apiKey({ orgId: fixture.kit.org.id, scopes: ['scanning:write'] }),
    );
    expect([401, 403]).toContain(key.status);
    expect((await stored(made.id))?.require_practice).toBe('offer');
  });

  it('does not find a session of another org or a Test session', async () => {
    const { call, kit } = fixture;
    expect(
      (await call('PUT', path('no-such-session'), { requirePractice: 'required' })).status,
    ).toBe(404);
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at)
       VALUES ('test-only', ?, 'test', 'T', '{}', 'UTC', 1, 1)`,
      [kit.org.id],
    );
    expect((await call('PUT', path('test-only'), { requirePractice: 'required' })).status).toBe(
      404,
    );
    expect((await stored('test-only'))?.require_practice).toBe('offer');
  });
});
