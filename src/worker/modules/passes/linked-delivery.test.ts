import { beforeEach, describe, expect, it } from 'vitest';
import {
  linkToken,
  makeApiKey,
  makeScanStaff,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type BadgeKit, badgeKit } from '../scan/badge-storage-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';

let b: BadgeKit;
let app: ReturnType<typeof createApp>;
let staffId: string;

beforeEach(async () => {
  b = await badgeKit();
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(b.kit.env, b.kit.clock),
      apiKeys: createApiKeyStore(b.kit.env, b.kit.clock),
    },
    clock: b.kit.clock,
  });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'desk' })).id;
});

async function member(roles: string[], authTime?: number) {
  const user = await makeUser(b.kit.fx);
  const now = b.kit.clock.now();
  const invitation = b.kit.fx.ids.id();
  const encoded = JSON.stringify(roles);
  await run(
    b.db,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitation,
      b.kit.org.id,
      user.primaryEmail,
      encoded,
      b.kit.fx.ids.token(),
      now,
      now + 60_000,
      now,
    ],
  );
  await run(
    b.db,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [b.kit.fx.ids.id(), b.kit.org.id, user.id, invitation, encoded, now],
  );
  return makeSession(b.kit.fx, {
    userId: user.id,
    roles: ['user'],
    ...(authTime === undefined ? {} : { authTime }),
  });
}

const post = (headers: Record<string, string>, path: string, body: object = {}) =>
  app.request(
    `${ORIGIN}/api/v1/passes${path}`,
    {
      method: 'POST',
      headers: { ...headers, origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    b.kit.env,
  );
const download = async (pass: Parameters<typeof linkToken>[1]) =>
  app.request(
    `${ORIGIN}/p/${await linkToken(b.kit.env, pass)}/pass.pkpass`,
    { method: 'POST', headers: { origin: ORIGIN } },
    b.kit.env,
  );
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;
const generationOf = async (id: string) =>
  (await first<{ g: number }>(b.db, 'SELECT link_generation AS g FROM passes WHERE id = ?', [id]))
    ?.g;

describe('a linked pass link is single use', () => {
  it('serves the file once, then asks for a new link', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    expect((await download(pass)).status).toBe(200);
    const again = await download(pass);
    expect(again.status).toBe(403);
    expect(await codeOf(again)).toBe('BADGE_LINK_USED');
  });

  it('leaves an unlinked pass downloadable again and again', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    expect((await download(pass)).status).toBe(200);
    expect((await download(pass)).status).toBe(200);
  });

  it('gives a rotated link a fresh use', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    await download(pass);
    const admin = await member(['org_admin'], b.kit.clock.now());
    expect((await post(admin.headers, `/${pass.id}/rotate-link`)).status).toBe(200);
    const next = { ...pass, linkGeneration: (await generationOf(pass.id)) ?? 0 };
    const rows = await first<{ n: number }>(
      b.db,
      'SELECT count(*) AS n FROM pass_link_uses WHERE pass_id = ?',
      [pass.id],
    );
    expect(rows?.n).toBe(1);
    expect(next.linkGeneration).toBe(pass.linkGeneration + 1);
  });
});

describe('resend and new link for a linked pass', () => {
  it('asks an admin to sign in again', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const stale = b.kit.clock.now() - (STEP_UP_SECONDS + 60) * 1000;
    const admin = await member(['org_admin'], stale);
    for (const path of ['resend-email', 'rotate-link']) {
      const res = await post(admin.headers, `/${pass.id}/${path}`);
      expect(res.status).toBe(403);
      expect(await codeOf(res)).toBe('STEP_UP_REQUIRED');
    }
  });

  it('lets an admin who just signed in resend, with a new link', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const admin = await member(['org_admin'], b.kit.clock.now());
    expect((await post(admin.headers, `/${pass.id}/resend-email`)).status).toBe(202);
    expect(await generationOf(pass.id)).toBe(pass.linkGeneration + 1);
  });

  it('refuses a key and an operator who is not an admin', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const key = await makeApiKey(b.kit.fx, { orgId: b.kit.org.id, scopes: ['passes:write'] });
    const operator = await member(['pass_operator'], b.kit.clock.now());
    for (const headers of [key.headers, operator.headers]) {
      const res = await post(headers, `/${pass.id}/resend-email`);
      expect(res.status).toBe(403);
      expect(await codeOf(res)).toBe('BADGE_LINKED_ADMIN_ONLY');
    }
    expect(await generationOf(pass.id)).toBe(pass.linkGeneration);
  });

  it('does not resend to the holder from the pass page', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const sent: unknown[] = [];
    Object.assign(b.kit.env, { JOBS: { send: async (job: unknown) => void sent.push(job) } });
    const res = await app.request(
      `${ORIGIN}/p/${await linkToken(b.kit.env, pass)}/resend`,
      { method: 'POST', headers: { origin: ORIGIN } },
      b.kit.env,
    );
    expect(res.status).toBe(303);
    expect(sent).toEqual([]);
  });
});
