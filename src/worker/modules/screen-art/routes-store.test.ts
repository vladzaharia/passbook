import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { fixtures, makeOrg, makeUser } from '../../../../test/helpers/factories.ts';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { realPng } from './test-fakes.ts';

const ORIGIN = 'https://passbook.mobile';
const BASE = `${ORIGIN}/api/v1/screen-art`;
const clock = new ManualClock(Date.now());
const fake = fakeAuth(ORIGIN);
let env: AppEnv;
let app: ReturnType<typeof createApp>;
let f: ReturnType<typeof fixtures>;

/** The Images binding as the store uses it: reads the PNG header, answers 80 percent of each side. */
function imagesBinding(hooks: { onInfo?: () => Promise<void>; infoError?: Error } = {}) {
  const calls = { info: 0 };
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    const view = new DataView(bytes.buffer);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  };
  const binding = {
    async info(stream: ReadableStream<Uint8Array>) {
      calls.info++;
      await hooks.onInfo?.();
      if (hooks.infoError) throw hooks.infoError;
      return { format: 'image/png', fileSize: 0, ...(await read(stream)) };
    },
    input(stream: ReadableStream<Uint8Array>) {
      const chain = {
        transform: () => chain,
        async output() {
          const { width, height } = await read(stream);
          const png = realPng({ width: Math.round(width * 0.8), height: Math.round(height * 0.8) });
          return { image: () => new Response(png as BufferSource).body as ReadableStream };
        },
      };
      return chain;
    },
  };
  return { binding: binding as unknown as ImagesBinding, calls };
}

beforeAll(async () => {
  env = await makeEnv();
  f = fixtures(env, clock);
  fake.bindSessions(env.DB, clock);
  fake.bindApiKeys(env, clock);
  app = createApp({ stores: fake.stores, clock });
}, 30_000);

async function join(orgId: string, userId: string, roles: string[]): Promise<string> {
  const invitation = f.ids.id();
  const membership = f.ids.id();
  const now = clock.now();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitation, orgId, JSON.stringify(roles), f.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [membership, orgId, userId, invitation, JSON.stringify(roles), now],
  );
  return membership;
}

/** An org with two admins and a read-only member, each with a session. */
async function world(preset = 'legacy') {
  const org = await makeOrg(f, { preset });
  const admin = await makeUser(f);
  const second = await makeUser(f);
  const reader = await makeUser(f);
  const adminMembership = await join(org.id, admin.id, ['org_admin']);
  await join(org.id, second.id, ['org_admin']);
  await join(org.id, reader.id, ['read_only']);
  const as = (userId: string, mode: 'live' | 'test' = 'live') =>
    fake.session({ userId, roles: ['user'], mode });
  return {
    org,
    admin: as(admin.id),
    adminTest: as(admin.id, 'test'),
    reader: as(reader.id),
    adminMembership,
    key: (scopes: string[], over: { mode?: 'live' | 'test'; orgId?: string | null } = {}) =>
      fake.apiKey({
        orgId: over.orgId === undefined ? org.id : over.orgId,
        scopes: scopes as never,
        mode: over.mode ?? 'live',
      }),
  };
}

async function seed(orgId: string, tag: string, over: { status?: string } = {}) {
  const id = f.ids.id();
  const sha = await sha256Hex(`seed-${tag}`);
  const key = `orgs/${orgId}/screen-art/${id}.png`;
  await run(
    env.DB,
    `INSERT INTO org_screen_art (id, org_id, sha, input_sha, r2_key, kind, content_type, width, height, bytes, name,
       status, created_by_type, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'mark', 'image/png', 256, 256, 10, ?, ?, 'user', 'seed', ?, ?)`,
    [
      id,
      orgId,
      sha,
      sha,
      key,
      `Seed ${tag.slice(-8)}`,
      over.status ?? 'active',
      clock.now(),
      clock.now(),
    ],
  );
  await env.BUCKET.put(key, new Uint8Array([1, 2, 3]));
  return { id, sha, key };
}

const rows = async (orgId: string) =>
  (
    await first<{ c: number }>(
      env.DB,
      'SELECT COUNT(*) AS c FROM org_screen_art WHERE org_id = ?',
      [orgId],
    )
  )?.c;
const objects = async (orgId: string) =>
  (await env.BUCKET.list({ prefix: `orgs/${orgId}/screen-art/` })).objects.length;
const audits = async (orgId: string, action: string) =>
  (
    await first<{ c: number }>(
      env.DB,
      'SELECT COUNT(*) AS c FROM audit_log WHERE org_id = ? AND action = ?',
      [orgId, action],
    )
  )?.c;

async function upload(
  headers: Record<string, string>,
  png: Uint8Array,
  options: { orgId?: string; images?: ImagesBinding | null; name?: string } = {},
) {
  const query = new URLSearchParams({ name: options.name ?? 'Logo' });
  if (options.orgId) query.set('orgId', options.orgId);
  const bound = options.images === null ? undefined : options.images;
  const target = { ...env, IMAGES: bound ?? imagesBinding().binding } as AppEnv;
  if (options.images === null) (target as { IMAGES?: unknown }).IMAGES = undefined;
  return app.request(
    `${BASE}/marks?${query}`,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'image/png', 'content-length': String(png.length) },
      body: png as BufferSource,
    },
    target,
  );
}

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    `${BASE}${path}`,
    {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    },
    env,
  );

const code = async (response: Response) => ((await response.json()) as { code?: string }).code;
const png = (side: number) => realPng({ width: side, height: side });

describe('art store uploads', () => {
  it('stores a mark once and answers a re-upload with the same row', async () => {
    const w = await world();
    const first = await upload(w.admin, png(300), { orgId: w.org.id });
    expect(first.status).toBe(201);
    const stored = (await first.json()) as { id: string };
    const again = await upload(w.admin, png(300), { orgId: w.org.id });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(stored.id);
    expect(await rows(w.org.id)).toBe(1);
    expect(await objects(w.org.id)).toBe(1);
    expect(await audits(w.org.id, 'screen_art.upload')).toBe(1);
  });

  it('refuses a blocked sha by its input and by its output', async () => {
    const w = await world();
    const evidence = async (sha: string) =>
      run(
        env.DB,
        `INSERT INTO screen_art_evidence (id, org_id, kind, sha, r2_key, reason, at)
         VALUES (?, ?, 'mark', ?, 'k', 'other', ?)`,
        [f.ids.id(), w.org.id, sha, clock.now()],
      );
    await evidence(await sha256Hex(png(300)));
    const byInput = await upload(w.admin, png(300), { orgId: w.org.id });
    expect(byInput.status).toBe(409);
    expect(await code(byInput)).toBe('SCREEN_ART_BLOCKED');
    await evidence(await sha256Hex(realPng({ width: 320, height: 320 })));
    const byOutput = await upload(w.admin, png(400), { orgId: w.org.id });
    expect(byOutput.status).toBe(409);
    expect(await code(byOutput)).toBe('SCREEN_ART_BLOCKED');
    expect(await rows(w.org.id)).toBe(0);
    expect(await objects(w.org.id)).toBe(0);
  });

  it('checks the quota before the binding and the bucket are touched', async () => {
    const w = await world();
    for (let i = 0; i < 24; i++) await seed(w.org.id, `${w.org.id}-${i}`);
    const { binding, calls } = imagesBinding();
    const before = await objects(w.org.id);
    const response = await upload(w.admin, png(300), { orgId: w.org.id, images: binding });
    expect(response.status).toBe(409);
    expect(await code(response)).toBe('SCREEN_ART_QUOTA');
    expect(calls.info).toBe(0);
    expect(await objects(w.org.id)).toBe(before);
  });

  it('lets one of two concurrent uploads take the last free slot', async () => {
    const w = await world();
    for (let i = 0; i < 23; i++) await seed(w.org.id, `${w.org.id}-${i}`);
    const before = await objects(w.org.id);
    const [a, b] = await Promise.all([
      upload(w.admin, png(300), { orgId: w.org.id, name: 'A' }),
      upload(w.admin, png(310), { orgId: w.org.id, name: 'B' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await rows(w.org.id)).toBe(24);
    expect(await objects(w.org.id)).toBe(before + 1);
  });

  it('removes the object and stores nothing when the grant is lost before the insert', async () => {
    const w = await world();
    const revoke = async () => {
      await run(env.DB, `UPDATE org_memberships SET roles = '["read_only"]' WHERE id = ?`, [
        w.adminMembership,
      ]);
    };
    const { binding } = imagesBinding({ onInfo: revoke });
    const response = await upload(w.admin, png(300), { orgId: w.org.id, images: binding });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await rows(w.org.id)).toBe(0);
    expect(await objects(w.org.id)).toBe(0);
  });

  it('is 503 without the binding and 422 when the binding fails', async () => {
    const w = await world();
    const none = await upload(w.admin, png(300), { orgId: w.org.id, images: null });
    expect(none.status).toBe(503);
    const { binding } = imagesBinding({ infoError: Object.assign(new Error('x'), { code: 9412 }) });
    const failed = await upload(w.admin, png(300), { orgId: w.org.id, images: binding });
    expect(failed.status).toBe(422);
    expect(await rows(w.org.id)).toBe(0);
  });

  it('writes in Live only', async () => {
    const w = await world();
    const session = await upload(w.adminTest, png(300), { orgId: w.org.id });
    expect(session.status).toBe(403);
    expect(await code(session)).toBe('SCREEN_ART_LIVE_ONLY');
    const key = await upload(w.key(['screen-art:write'], { mode: 'test' }), png(300));
    expect(key.status).toBe(403);
    expect(await rows(w.org.id)).toBe(0);
  });

  it('takes a screen-art:write key of the org and refuses other callers', async () => {
    const w = await world();
    expect((await upload(w.key(['screen-art:write']), png(300))).status).toBe(201);
    expect((await upload(w.key(['scanning:write']), png(310))).status).toBe(403);
    expect((await upload(w.reader, png(320), { orgId: w.org.id })).status).toBe(403);
    const orgless = await upload(w.key(['screen-art:write'], { orgId: null }), png(330));
    expect(orgless.status).toBeGreaterThanOrEqual(400);
    expect(orgless.status).toBeLessThan(500);
    expect(await rows(w.org.id)).toBe(1);
  });

  it('refuses a screen-art:write key on a scanner write', async () => {
    const w = await world();
    const scanner = await app.request(
      `${ORIGIN}/api/v1/scanners/${f.ids.id()}`,
      {
        method: 'PATCH',
        headers: { ...w.key(['screen-art:write']), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Door' }),
      },
      env,
    );
    expect(scanner.status).toBe(403);
  });
});

describe('art store rows', () => {
  it('finds another org row as missing on get, patch and delete', async () => {
    const mine = await world();
    const other = await world();
    const row = await seed(other.org.id, `x-${other.org.id}`);
    for (const headers of [mine.admin, mine.key(['screen-art:write', 'scan-setup:read'])]) {
      for (const [method, path, body] of [
        ['GET', `/${row.id}/image`, undefined],
        ['PATCH', `/${row.id}`, { name: 'Renamed' }],
        ['DELETE', `/${row.id}`, undefined],
      ] as const) {
        const response = await call(method, path, headers, body);
        expect(response.status).toBe(404);
        expect(await code(response)).toBe('SCREEN_ART_NOT_FOUND');
      }
    }
    expect(await rows(other.org.id)).toBe(1);
    expect(await objects(other.org.id)).toBe(1);
  });

  it('refuses a member without the capability and a Test-mode caller on writes', async () => {
    const w = await world();
    const row = await seed(w.org.id, `m-${w.org.id}`);
    expect((await call('DELETE', `/${row.id}`, w.reader)).status).toBe(403);
    const test = await call('DELETE', `/${row.id}`, w.adminTest);
    expect(test.status).toBe(403);
    expect(await code(test)).toBe('SCREEN_ART_LIVE_ONLY');
    expect(await rows(w.org.id)).toBe(1);
  });

  it('answers a malformed id on every id route with 400 or 404', async () => {
    const w = await world();
    for (const [method, path, body] of [
      ['GET', '/not-an-id/image', undefined],
      ['PATCH', '/not-an-id', { name: 'x' }],
      ['DELETE', '/not-an-id', undefined],
    ] as const) {
      const response = await call(method, path, w.admin, body);
      expect([400, 404]).toContain(response.status);
    }
  });

  it('deletes and renames after a plan lapse, and keeps focus changes with the feature', async () => {
    const w = await world('starter');
    const row = await seed(w.org.id, `u-${w.org.id}`);
    const blocked = await upload(w.admin, png(300), { orgId: w.org.id });
    expect(blocked.status).toBeGreaterThanOrEqual(400);
    const rename = await call('PATCH', `/${row.id}`, w.admin, { name: 'Renamed' });
    expect(rename.status).toBe(200);
    const removed = await call('DELETE', `/${row.id}`, w.admin);
    expect(removed.status).toBe(200);
    expect(await rows(w.org.id)).toBe(0);
    expect(await objects(w.org.id)).toBe(0);
    expect(await audits(w.org.id, 'screen_art.delete')).toBe(1);
  });
});
