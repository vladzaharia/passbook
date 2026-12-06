import { beforeAll, describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0564_accepted_codes_tags.sql?raw';
import { makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { updateScanner } from './scanners.ts';
import { enrolledSunTag, type SunKeyset, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

type Fixture = Awaited<ReturnType<TagScanFixture['door']>>;

const OFF = ['live', 'typed', 'print'];
const SECURE = ['live', 'secure-nfc', 'typed', 'print'];
const ALL = ['live', 'secure-nfc', 'basic-nfc', 'typed', 'print'];

let f: TagScanFixture;
let ks: SunKeyset;
let authority: TenantPassWrite;
const rows: Record<string, { door: Fixture; desk: Fixture }> = {};
const idsOf = (name: string) => [rows[name]?.door.id ?? '', rows[name]?.desk.id ?? ''];
const LEGACY: Record<string, { key: 'level' | 'min'; value: string } | null> = {
  off: { key: 'level', value: 'off' },
  secure: { key: 'level', value: 'secure' },
  basic: { key: 'level', value: 'basic' },
  unknown: { key: 'level', value: 'strictest' },
  minSecure: { key: 'min', value: 'secure' },
  none: null,
};

const settingsOf = async (table: 'scanners' | 'scanning_sessions', id: string) =>
  JSON.parse(
    (
      await first<{ settings: string }>(
        f.kit.env.DB,
        `SELECT settings FROM ${table} WHERE id = ?`,
        [id],
      )
    )?.settings ?? '{}',
  ) as { tags?: Record<string, unknown>; checkIn?: { acceptedCodes?: string[] } };

beforeAll(async () => {
  f = await tagScanFixture();
  ks = await sunKeyset(f.kit, f.kit.org.id);
  const fixture = await makeSession(f.kit.fx, { userId: 'admin-1', roles: ['admin'] });
  const auth = await createSessionStore(f.kit.env, f.kit.clock).resolve(fixture.cookieValue);
  if (auth?.kind !== 'session') throw new Error('Missing admin session.');
  authority = await tenantAuthorityOf(f.kit.ctx, auth, f.kit.org.id, 'scanning:manage');
  for (const [name, legacy] of Object.entries(LEGACY)) {
    const door = await f.door();
    const desk = await f.desk();
    rows[name] = { door, desk };
    for (const id of [door.id, desk.id])
      await run(
        f.kit.env.DB,
        `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at)
         SELECT id, org_id, mode, 'Session', settings, 'UTC', 1, 1 FROM scanners WHERE id = ?`,
        [id],
      );
    if (!legacy) continue;
    for (const id of [door.id, desk.id])
      for (const table of ['scanners', 'scanning_sessions'])
        await run(
          f.kit.env.DB,
          `UPDATE ${table} SET settings = json_set(settings, '$.tags.${legacy.key}', ?) WHERE id = ?`,
          [legacy.value, id],
        );
  }
  const steps = migration
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  await f.kit.env.DB.exec(steps.replace(/\s+/g, ' ').trim());
});

const expected: Record<string, string[] | undefined> = {
  off: OFF,
  secure: SECURE,
  basic: undefined,
  unknown: OFF,
  minSecure: SECURE,
  none: undefined,
};

describe('0564 accepted codes tags', () => {
  it.each(Object.keys(LEGACY))(
    'converts %s on scanners and sessions, dropping the legacy keys',
    async (name) => {
      for (const table of ['scanners', 'scanning_sessions'] as const) {
        for (const id of idsOf(name)) {
          const s = await settingsOf(table, id);
          expect(s.tags ?? {}).not.toHaveProperty('level');
          expect(s.tags ?? {}).not.toHaveProperty('min');
          expect(s.checkIn?.acceptedCodes).toEqual(expected[name]);
        }
      }
    },
  );

  it('a converted secure door admits a Secure tag and refuses a Basic one', async () => {
    const headers = rows.secure?.door.headers ?? {};
    const bindDesk = await f.desk();
    const { card } = await f.pass();
    const basic = f.read();
    expect((await f.bind(bindDesk, { card, tag: basic })).status).toBe(200);
    expect(await act(headers, { tag: basic, method: 'nfc' })).toMatchObject({
      kind: 'refused',
      reason: 'tag_not_allowed',
    });
    const { pass } = await f.pass();
    const uid = `04${(Math.random() * 2 ** 48).toString(16).replace('.', '').padEnd(12, '0').slice(0, 12)}`;
    await enrolledSunTag(f.kit, ks, uid, pass, 5);
    expect(await act(headers, { tag: await sunTap(ks, uid, 6), method: 'nfc' })).toMatchObject({
      kind: 'ok',
    });
  });

  it('bind is refused on a converted off door and on a converted secure desk', async () => {
    const { card } = await f.pass();
    const desks = {
      off: rows.off?.desk.headers ?? {},
      secure: rows.secure?.desk.headers ?? {},
      unknown: rows.unknown?.desk.headers ?? {},
      basic: rows.basic?.desk.headers ?? {},
    };
    const bind = async (h: Record<string, string>) => {
      const res = await f.kit.post(h, '/tags/bind', { idempotencyKey: key(), tag: f.read(), card });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    expect(await bind(desks.off)).toMatchObject({ status: 409, body: { code: 'TAGS_OFF' } });
    expect(await bind(desks.unknown)).toMatchObject({ status: 409, body: { code: 'TAGS_OFF' } });
    expect(await bind(desks.secure)).toMatchObject({
      status: 409,
      body: { code: 'TAG_SECURE_REQUIRED' },
    });
    expect((await bind(desks.basic)).status).toBe(200);
  });

  it('renaming the role or changing accepts keeps the tag tiers', async () => {
    const id = rows.secure?.door.id ?? '';
    await updateScanner(
      f.kit.ctx,
      'admin-1',
      id,
      { settings: { roleWithoutSignIn: 'desk' } },
      authority,
    );
    expect((await settingsOf('scanners', id)).checkIn?.acceptedCodes).toEqual(SECURE);
    await updateScanner(f.kit.ctx, 'admin-1', id, { accepts: { templateIds: [f.tpl] } }, authority);
    expect((await settingsOf('scanners', id)).checkIn?.acceptedCodes).toEqual(SECURE);
    expect((await settingsOf('scanning_sessions', id)).checkIn?.acceptedCodes).toEqual(SECURE);
  });
});

describe('acceptedCodes alone does not configure admission', () => {
  const presence = (id: string) =>
    f.count('SELECT count(*) AS n FROM scan_presence WHERE pass_id = ?', [id]);

  const twice = async (headers: Record<string, string>, pass: Parameters<typeof codeOf>[0]) => {
    const out: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await act(headers, codeOf(pass));
      out.push({ kind: r.kind, reason: r.reason ?? null });
    }
    return out;
  };

  it('a door with only checkIn.acceptedCodes admits as a plain door', async () => {
    const plain = await f.door();
    const withCodes = await f.kit.scanner({
      templateIds: [f.tpl],
      settings: { roleWithoutSignIn: 'door', checkIn: { acceptedCodes: ALL } },
    });
    const a = (await f.pass()).pass;
    const b = (await f.pass()).pass;
    expect(await twice(withCodes.headers, b)).toEqual(await twice(plain.headers, a));
    expect(await presence(b.id)).toBe(await presence(a.id));
  });

  it('a pass with only checkIn.acceptedCodes admits as a plain pass', async () => {
    const plain = await f.door();
    const a = (await f.pass()).pass;
    const b = (await f.pass()).pass;
    await run(
      f.kit.env.DB,
      'INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, 1)',
      [b.id, f.kit.org.id, JSON.stringify({ acceptedCodes: ALL })],
    );
    expect(await twice(plain.headers, b)).toEqual(await twice(plain.headers, a));
    expect(await presence(b.id)).toBe(await presence(a.id));
  });
});

const act = (headers: Record<string, string>, input: unknown) =>
  f.kit
    .post(headers, '/actions', {
      idempotencyKey: key(),
      input,
      clientTs: f.kit.clock.now(),
      actionId: 'auto',
    })
    .then((r) => r.json() as Promise<Record<string, unknown>>);
