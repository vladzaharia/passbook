import { beforeEach, describe, expect, it } from 'vitest';
import { linkToken, makeScanStaff, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { type BadgeKit, badgeKit } from '../scan/badge-storage-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { guardLinkedOutlet, spendOutstandingLinks } from './linked-delivery.ts';
import { passLinks, passLinkToken } from './pass-links.ts';
import { hasActiveBadgeLink } from './repo-linked.ts';
import { getPass } from './repo-read-pass.ts';

let b: BadgeKit;
let app: ReturnType<typeof createApp>;
let staffId: string;
let adminHeaders: Record<string, string>;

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
  const user = await makeUser(b.kit.fx);
  const now = b.kit.clock.now();
  const invitation = b.kit.fx.ids.id();
  await run(
    b.db,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitation,
      b.kit.org.id,
      user.primaryEmail,
      '["org_admin"]',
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
    [b.kit.fx.ids.id(), b.kit.org.id, user.id, invitation, '["org_admin"]', now],
  );
  adminHeaders = (await makeSession(b.kit.fx, { userId: user.id, roles: ['user'], authTime: now }))
    .headers;
});

const uses = async (id: string) =>
  (
    await first<{ n: number }>(b.db, 'SELECT count(*) AS n FROM pass_link_uses WHERE pass_id = ?', [
      id,
    ])
  )?.n;
const url = async (pass: Parameters<typeof linkToken>[1], tail: string) =>
  `${ORIGIN}/p/${await linkToken(b.kit.env, pass)}${tail}`;
const send = (path: string, method: string) =>
  app.request(path, { method, headers: { origin: ORIGIN } }, b.kit.env);

describe('H1 detail withholds the live links of a linked pass', () => {
  it('returns null links when linked, real ones when not', async () => {
    const linked = await b.pass({ holderEmail: 'holder@example.test' });
    const plain = await b.pass({ holderEmail: 'other@example.test' });
    await b.link(staffId, linked.id);
    const get = async (id: string) => {
      const res = await app.request(
        `${ORIGIN}/api/v1/passes/${id}`,
        { headers: adminHeaders },
        b.kit.env,
      );
      const text = await res.text();
      return { text, body: JSON.parse(text) as Record<string, string | null> };
    };
    const hidden = await get(linked.id);
    expect(hidden.body).toMatchObject({ downloadUrl: null, publicUrl: null, assetBaseUrl: null });
    expect(hidden.text).not.toContain(await linkToken(b.kit.env, linked));
    const shown = await get(plain.id);
    expect(shown.body.downloadUrl).toContain('/pass.pkpass');
    expect(shown.body.assetBaseUrl).toContain(await linkToken(b.kit.env, plain));
  });
});

describe('the one link function', () => {
  it('gives no token for a linked pass unless it is the admin resend', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    const token = await linkToken(b.kit.env, pass);
    expect(await passLinkToken(b.kit.ctx, pass, 'view')).toBe(token);
    await b.link(staffId, pass.id);
    expect(await passLinkToken(b.kit.ctx, pass, 'view')).toBeNull();
    expect(await passLinks(b.kit.ctx, pass, 'view')).toBeNull();
    expect(await passLinkToken(b.kit.ctx, pass, 'resend')).toBe(token);
    const links = await passLinks(b.kit.ctx, pass, 'resend');
    expect(links?.assetBaseUrl).toContain(token);
  });
});

describe('a mail queued before the pass was linked', () => {
  it('is cancelled at send time and sends nothing', async () => {
    const source = await b.pass({ holderEmail: 'holder@example.test' });
    const pass = await getPass(b.db, source.id);
    if (!pass) throw new Error('pass missing');
    const ctx = jobCtxOf(b.kit);
    const { outboxId } = await enqueuePassEmail(ctx, {
      passId: pass.id,
      to: 'holder@example.test',
      attach: true,
      expected: pass,
    });
    await b.link(staffId, pass.id);
    await handleEmailSend({ kind: 'email.send', outboxId }, ctx);
    expect(b.kit.mailer.sent).toHaveLength(0);
    const row = await first<{ state: string; error_code: string | null }>(
      b.db,
      'SELECT state, error_code FROM outbox WHERE id = ?',
      [outboxId],
    );
    expect(row).toMatchObject({ state: 'cancelled', error_code: 'BADGE_LINKED_ADMIN_ONLY' });
  });
});

describe('H4 a linked pass is never printed', () => {
  it('refuses the holder print mint', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const res = await send(await url(pass, '/print'), 'POST');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('PRINTING_OFF');
  });
});

describe('M2 linking spends the link already out', () => {
  it('records a use of every kind for the current generation', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await spendOutstandingLinks(b.kit.ctx, pass.id);
    expect(await uses(pass.id)).toBe(3);
  });
});

describe('M4 the link spends only on POST', () => {
  it('shows a page on GET and HEAD, spends on POST', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const link = await url(pass, '/pass.pkpass');
    for (const method of ['GET', 'HEAD']) {
      const res = await send(link, method);
      expect(res.headers.get('content-type')).toContain('text/html');
    }
    expect(await uses(pass.id)).toBe(0);
    expect((await send(link, 'POST')).status).toBe(200);
    expect(await uses(pass.id)).toBe(1);
    expect((await send(link, 'POST')).status).toBe(403);
  });

  it('serves an unlinked pass straight away on GET', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    const res = await send(await url(pass, '/pass.pkpass'), 'GET');
    expect(res.headers.get('content-type')).not.toContain('text/html');
  });
});

describe('L1 resend validates before it rotates', () => {
  it('leaves the link alone when there is nobody to mail', async () => {
    const pass = await b.pass();
    await b.link(staffId, pass.id);
    const res = await app.request(
      `${ORIGIN}/api/v1/passes/${pass.id}/resend-email`,
      {
        method: 'POST',
        headers: { ...adminHeaders, origin: ORIGIN, 'content-type': 'application/json' },
        body: '{"attach":true}',
      },
      b.kit.env,
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    const row = await first<{ g: number }>(
      b.db,
      'SELECT link_generation AS g FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.g).toBe(pass.linkGeneration);
  });
});

describe('L2 give-back is once and tied to its claim', () => {
  it('returns the use once, and not a later claim', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    const first1 = await guardLinkedOutlet(b.kit.ctx, pass, 'download');
    await first1.giveBack();
    expect(await uses(pass.id)).toBe(0);
    const second = await guardLinkedOutlet(b.kit.ctx, pass, 'download');
    await first1.giveBack();
    expect(await uses(pass.id)).toBe(1);
    await expect(guardLinkedOutlet(b.kit.ctx, pass, 'download')).rejects.toMatchObject({
      code: 'BADGE_LINK_USED',
    });
    expect(second.linked).toBe(true);
  });

  it('claims atomically: an unlinked pass records nothing', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    expect((await guardLinkedOutlet(b.kit.ctx, pass, 'download')).linked).toBe(false);
    expect(await uses(pass.id)).toBe(0);
  });
});

describe('L4 the linked check is scoped to the org', () => {
  it('does not see a link under another org', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    expect(await hasActiveBadgeLink(b.db, pass.id, b.kit.org.id)).toBe(true);
    expect(await hasActiveBadgeLink(b.db, pass.id, 'other-org')).toBe(false);
  });
});

describe('H3 holder mail is refused for a linked pass', () => {
  it('withholds on the guard for every outlet', async () => {
    const pass = await b.pass({ holderEmail: 'holder@example.test' });
    await b.link(staffId, pass.id);
    await expect(guardLinkedOutlet(b.kit.ctx, pass, 'refuse')).rejects.toMatchObject({
      code: 'BADGE_LINKED_ADMIN_ONLY',
    });
    expect((await guardLinkedOutlet(b.kit.ctx, pass, 'withhold')).linked).toBe(true);
  });
});
