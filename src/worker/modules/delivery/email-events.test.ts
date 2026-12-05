import { beforeAll, describe, expect, it, vi } from 'vitest';
import { handleEmailEvents } from '../../jobs/email-events.ts';
import { all } from '../../platform/db.ts';
import type { Logger } from '../../platform/log.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { jobCtxOf } from './delivery-test-fixtures.ts';
import { EMAIL_EVENTS_QUEUE, handleEmailEvent } from './email-events.ts';
import { withSuppression } from './suppression.ts';

let kit: Kit;
let ctx: ServiceContext;
let logs: { level: string; event: string; data: unknown }[];
beforeAll(async () => {
  kit = await setupKit();
});
const fresh = () => {
  logs = [];
  const at =
    (level: string) =>
    (event: string, data?: unknown): void => {
      logs.push({ level, event, data });
    };
  const log = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
  ctx = { ...jobCtxOf(kit), log: log as unknown as Logger };
};
let n = 0;
const addr = () => `bounce-${++n}@example.com`;
const domain = () => kit.env.EMAIL_FROM.slice(kit.env.EMAIL_FROM.indexOf('@') + 1);
const event = (
  type: string,
  recipient: string,
  extra: Record<string, unknown> = {},
  sourceDomain = domain(),
) => ({
  type: `cf.email.sending.message.${type}`,
  source: { type: 'email.sending', domain: sourceDomain },
  payload: { eventId: `e${n}`, recipient, ...extra },
});
const rows = () =>
  all<{ scope: string; org_id: string | null; reason: string }>(
    kit.env.DB,
    'SELECT scope, org_id, reason FROM email_suppressions',
  );

describe('email events', () => {
  it('a hard bounce suppresses platform-wide, once, and the send is not attempted', async () => {
    fresh();
    const to = addr();
    const before = (await rows()).length;
    const body = event('bounced', to, { bounce: { type: 'hard' } });
    await handleEmailEvent(ctx, body);
    await handleEmailEvent(ctx, body);
    const added = (await rows()).slice(before);
    expect(added).toEqual([{ scope: 'platform', org_id: null, reason: 'bounce' }]);
    const sent = kit.mailer.sent.length;
    const out = await withSuppression(kit.env, kit.mailer).send({
      to: to.replace('@', '+x@'),
      subject: 's',
      html: 'x',
      text: 'x',
      orgId: kit.org.id,
    });
    expect(out).toMatchObject({ suppressed: true });
    expect(kit.mailer.sent.length).toBe(sent);
    expect(JSON.stringify(logs)).not.toContain(to);
  });
  it('a hard bounce for a tagged address suppresses nothing; a plain one does', async () => {
    fresh();
    const before = (await rows()).length;
    await handleEmailEvent(
      ctx,
      event('bounced', 'tag+b@example.com', { bounce: { type: 'hard' } }),
    );
    expect((await rows()).length).toBe(before);
    expect(logs.at(-1)?.data).toMatchObject({ code: 'EMAIL_BOUNCE_TAGGED_ADDRESS' });
    expect(JSON.stringify(logs)).not.toContain('tag+b');
    await handleEmailEvent(ctx, event('bounced', 'tag@example.com', { bounce: { type: 'hard' } }));
    expect((await rows()).length).toBe(before + 1);
  });
  it('a complaint for a tagged address suppresses the mailbox key', async () => {
    fresh();
    await handleEmailEvent(ctx, event('complained', 'cx+b@example.com'));
    const sent = kit.mailer.sent.length;
    const out = await withSuppression(kit.env, kit.mailer).send({
      to: 'cx@example.com',
      subject: 's',
      html: 'x',
      text: 'x',
    });
    expect(out).toMatchObject({ suppressed: true });
    expect(kit.mailer.sent.length).toBe(sent);
  });
  it('a soft bounce is logged only', async () => {
    fresh();
    const before = (await rows()).length;
    await handleEmailEvent(ctx, event('bounced', addr(), { bounce: { type: 'soft' } }));
    expect((await rows()).length).toBe(before);
    expect(logs.at(-1)?.data).toMatchObject({ code: 'EMAIL_SOFT_BOUNCE' });
  });
  it('a complaint suppresses', async () => {
    fresh();
    const before = (await rows()).length;
    await handleEmailEvent(ctx, event('complained', addr(), { complaint: { type: 'abuse' } }));
    expect((await rows()).slice(before)).toEqual([
      { scope: 'platform', org_id: null, reason: 'complaint' },
    ]);
  });
  it('drops a foreign sending domain', async () => {
    fresh();
    const before = (await rows()).length;
    await handleEmailEvent(
      ctx,
      event('bounced', addr(), { bounce: { type: 'hard' } }, 'other.example'),
    );
    expect((await rows()).length).toBe(before);
    expect(logs.at(-1)?.data).toMatchObject({ code: 'EMAIL_EVENT_FOREIGN_DOMAIN' });
  });
  it('ignores other event types', async () => {
    fresh();
    const before = (await rows()).length;
    await handleEmailEvent(ctx, event('delivered', addr()));
    expect((await rows()).length).toBe(before);
    expect(logs.at(-1)?.data).toMatchObject({ code: 'EMAIL_EVENT_IGNORED' });
  });
  it('acks a malformed message and logs a code', async () => {
    const ack = vi.fn();
    const retry = vi.fn();
    const batch = {
      queue: EMAIL_EVENTS_QUEUE,
      messages: [
        { id: 'm1', body: 'nonsense', attempts: 1, ack, retry },
        { id: 'm2', body: { type: 'cf.email.sending.message.bounced' }, attempts: 1, ack, retry },
      ],
    } as unknown as MessageBatch<unknown>;
    await handleEmailEvents(batch, kit.env, {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext);
    expect(ack).toHaveBeenCalledTimes(2);
    expect(retry).not.toHaveBeenCalled();
  });
  it('acks and logs a write the database refuses', async () => {
    fresh();
    const db = {
      prepare: () => ({
        bind: () => ({
          run: async () => {
            throw new Error('FOREIGN KEY constraint failed');
          },
        }),
      }),
    };
    ctx = { ...ctx, env: { ...kit.env, DB: db } as unknown as typeof kit.env };
    await handleEmailEvent(ctx, event('complained', addr()));
    expect(logs.at(-1)?.data).toMatchObject({ code: 'EMAIL_EVENT_REFUSED' });
  });
  it('retries when the write fails', async () => {
    const ack = vi.fn();
    const retry = vi.fn();
    const env = { ...kit.env, DB: {} } as typeof kit.env;
    const batch = {
      queue: EMAIL_EVENTS_QUEUE,
      messages: [
        {
          id: 'm1',
          body: event('complained', addr()),
          attempts: 1,
          ack,
          retry,
        },
      ],
    } as unknown as MessageBatch<unknown>;
    await handleEmailEvents(batch, env, { waitUntil: () => {} } as unknown as ExecutionContext);
    expect(ack).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledOnce();
  });
});
