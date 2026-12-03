import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { issueMagicLink } from '../auth/magic-service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { fakeLimiter } from '../auth/test-support.ts';
import { overrideDeps } from '../passes/deps.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { jobCtxOf } from './delivery-test-fixtures.ts';
import { unsubscribeFor } from './email-suppressed.ts';
import { enqueuePassEmail } from './issuance-intent.ts';
import { handleEmailSend } from './jobs.ts';
import { recipientKey } from './recipient-key.ts';
import { getOutbox } from './repo-outbox.ts';
import { insertSuppression } from './repo-suppression.ts';
import { unsubscribeToken, withSuppression } from './suppression.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let n = 0;
beforeAll(async () => {
  kit = await setupKit();
  overrideDeps(kit.env, { mailer: withSuppression(kit.env, kit.mailer) });
});

const addr = () => `holder-${++n}@example.com`;
async function suppress(scope: 'org' | 'platform', to: string, orgId = kit.org.id) {
  await insertSuppression(kit.env.DB, {
    id: kit.ctx.ids.id(),
    scope,
    orgId: scope === 'org' ? orgId : null,
    recipientKey: await recipientKey(kit.env, to),
    reason: scope === 'org' ? 'unsubscribe' : 'bounce',
    now: kit.ctx.clock.now(),
  });
}
const msg = (to: string, orgId?: string) => ({
  to,
  subject: 's',
  html: '<p>x</p>',
  text: 'x',
  ...(orgId ? { orgId } : {}),
});

describe('mailer suppression', () => {
  it('skips an org-suppressed recipient for that org only, and any alias of the mailbox', async () => {
    const to = addr();
    await suppress('org', to);
    const before = kit.mailer.sent.length;
    const mailer = withSuppression(kit.env, kit.mailer);
    expect(await mailer.send(msg(to, kit.org.id))).toMatchObject({ suppressed: true });
    expect(await mailer.send(msg(to.replace('@', '+tag@'), kit.org.id))).toMatchObject({
      suppressed: true,
    });
    expect(kit.mailer.sent.length).toBe(before);
    expect(await mailer.send(msg(to, 'other-org'))).not.toHaveProperty('suppressed');
    expect(await mailer.send(msg(to))).not.toHaveProperty('suppressed');
    expect(kit.mailer.sent.length).toBe(before + 2);
  });
  it('a platform suppression blocks every org', async () => {
    const to = addr();
    await suppress('platform', to);
    const mailer = withSuppression(kit.env, kit.mailer);
    expect(await mailer.send(msg(to, 'other-org'))).toMatchObject({ suppressed: true });
    expect(await mailer.send(msg(to))).toMatchObject({ suppressed: true });
  });
  it('stores a digest, never the address', async () => {
    const to = addr();
    await suppress('org', to);
    const rows = await all<Record<string, unknown>>(kit.env.DB, 'SELECT * FROM email_suppressions');
    expect(JSON.stringify(rows)).not.toContain(to);
  });
});

describe('pass mail', () => {
  async function queue(to: string) {
    const source = await kit.pass();
    const pass = await getPass(kit.env.DB, source.id);
    if (!pass) throw new Error('pass missing');
    const ctx = jobCtxOf(kit);
    const { outboxId } = await enqueuePassEmail(ctx, {
      passId: pass.id,
      to,
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, ctx);
    return outboxId;
  }
  it('carries an unsubscribe link and one-click headers', async () => {
    const to = addr();
    await queue(to);
    const sent = kit.mailer.sent.at(-1);
    expect(sent?.text).toMatch(/Unsubscribe: https?:\/\/\S+\/u\//);
    expect(sent?.headers?.['List-Unsubscribe']).toMatch(/^<https:\/\/\S+\/u\/\S+>$/);
    expect(sent?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(sent?.orgId).toBe(kit.org.id);
  });
  it('sends no one-click headers for a non-https link, which Email Sending would reject', async () => {
    const ctx = jobCtxOf(kit);
    const plain = await unsubscribeFor(ctx, 'http://localhost:5173', kit.org.id, addr());
    expect(plain.url).toMatch(/^http:\/\/localhost:5173\/u\//);
    expect(plain.headers).toEqual({});
    const tls = await unsubscribeFor(ctx, ORIGIN, kit.org.id, addr());
    expect(tls.headers['List-Unsubscribe']).toBe(`<${tls.url}>`);
  });
  it('cancels the outbox row for a suppressed address without sending', async () => {
    const to = addr();
    await suppress('org', to);
    const before = kit.mailer.sent.length;
    const id = await queue(to);
    expect(kit.mailer.sent.length).toBe(before);
    const row = await getOutbox(kit.env.DB, id);
    expect(row?.state).toBe('cancelled');
    expect(row?.errorCode).toBe('RECIPIENT_SUPPRESSED');
  });
});

describe('unsubscribe page', () => {
  function app() {
    const env = {
      ...kit.env,
      RL_PUBLIC: fakeLimiter(1000) as unknown as RateLimit,
    };
    const a = createApp({
      stores: {
        sessions: createSessionStore(env, kit.clock),
        apiKeys: createApiKeyStore(env, kit.clock),
        scanners: denyAllStores.scanners,
      },
      clock: kit.clock,
    });
    return (path: string, method: 'GET' | 'POST') =>
      a.request(`${ORIGIN}${path}`, { method }, env, {
        waitUntil() {},
        passThroughOnException() {},
      } as unknown as ExecutionContext);
  }
  it('a GET only asks; a POST suppresses the org and is idempotent', async () => {
    const to = addr();
    const token = await unsubscribeToken(kit.env, kit.org.id, to);
    const call = app();
    const ask = await call(`/u/${token}`, 'GET');
    expect(ask.status).toBe(200);
    expect(await ask.text()).not.toContain(to);
    const mailer = withSuppression(kit.env, kit.mailer);
    expect(await mailer.send(msg(to, kit.org.id))).not.toHaveProperty('suppressed');
    expect((await call(`/u/${token}`, 'POST')).status).toBe(200);
    expect((await call(`/u/${token}`, 'POST')).status).toBe(200);
    expect(await mailer.send(msg(to, kit.org.id))).toMatchObject({ suppressed: true });
  });
  it('refuses a forged or altered token', async () => {
    const to = addr();
    const token = await unsubscribeToken(kit.env, kit.org.id, to);
    const forged = token.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
    const swapped = token.replace(kit.org.id, 'other-org');
    const call = app();
    for (const bad of [forged, swapped, 'junk']) {
      expect((await call(`/u/${bad}`, 'POST')).status).toBe(404);
    }
    const mailer = withSuppression(kit.env, kit.mailer);
    expect(await mailer.send(msg(to, kit.org.id))).not.toHaveProperty('suppressed');
  });
});

describe('sign-in mail', () => {
  it('still goes to an address suppressed for the org and the platform', async () => {
    const to = addr();
    await suppress('org', to);
    await suppress('platform', to);
    // The production default mailer, unwrapped: auth mail never passes the suppression check.
    const send = vi.spyOn(kit.env.EMAIL, 'send').mockResolvedValue({ messageId: 'x' });
    await issueMagicLink(kit.ctx, {
      email: to,
      purpose: 'sign_in',
    } as Parameters<typeof issueMagicLink>[1]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ to });
    send.mockRestore();
  });
});
