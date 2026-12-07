import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { createFakeMailer } from '../../../../test/helpers/fakes.ts';
import { createDetachedContext } from '../../platform/service-context.ts';
import { submitAccessRequest } from './service.ts';

const input = {
  turnstileToken: 'token',
  name: 'Maya Lin',
  email: 'maya@studio.example',
  org: 'Studio <Lin>',
  purpose: 'Events and tickets',
  size: 'under-500',
  message: '<img src=x onerror=alert(1)>',
};

describe('submitAccessRequest', () => {
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM access_requests').run();
  });

  it('sends to the configured inbox, replies to the sender and escapes the body', async () => {
    const ctx = createDetachedContext(
      await makeEnv({ ACCESS_REQUEST_EMAIL: 'Inbox@PassBook.example' }),
    );
    const mailer = createFakeMailer();
    await submitAccessRequest(ctx, input, { mailer });
    expect(mailer.sent).toHaveLength(1);
    const mail = mailer.sent[0];
    expect(mail?.to).toBe('inbox@passbook.example');
    expect(mail?.replyTo).toBe('maya@studio.example');
    expect(mail?.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(mail?.html).not.toContain('<img src=x');
    expect(mail?.html).toContain('Studio &lt;Lin&gt;');
  });

  it('the honeypot sends nothing and resolves', async () => {
    const ctx = createDetachedContext(await makeEnv());
    const mailer = createFakeMailer();
    await expect(
      submitAccessRequest(ctx, { ...input, website: 'x' }, { mailer }),
    ).resolves.toBeUndefined();
    expect(mailer.sent).toHaveLength(0);
  });

  it('a mailer failure is logged and the request stays stored', async () => {
    const ctx = createDetachedContext(
      await makeEnv({ ACCESS_REQUEST_EMAIL: 'in@passbook.example' }),
    );
    const mailer = createFakeMailer();
    mailer.fail = new Error('down');
    await expect(submitAccessRequest(ctx, input, { mailer })).resolves.toBeUndefined();
    const row = await ctx.env.DB.prepare(
      'SELECT status, submit_count FROM access_requests',
    ).first();
    expect(row).toEqual({ status: 'open', submit_count: 1 });
  });

  it('a store failure is a 503 ACCESS_STORE_UNAVAILABLE and sends nothing', async () => {
    const ctx = createDetachedContext({ ...(await makeEnv()), DB: undefined as never });
    const mailer = createFakeMailer();
    await expect(submitAccessRequest(ctx, input, { mailer })).rejects.toMatchObject({
      status: 503,
      code: 'ACCESS_STORE_UNAVAILABLE',
    });
    expect(mailer.sent).toHaveLength(0);
  });

  it('a resubmit raises the count and keeps the stored fields', async () => {
    const ctx = createDetachedContext(
      await makeEnv({ ACCESS_REQUEST_EMAIL: 'in@passbook.example' }),
    );
    const mailer = createFakeMailer();
    await submitAccessRequest(ctx, input, { mailer });
    await submitAccessRequest(ctx, { ...input, message: 'second' }, { mailer });
    const row = await ctx.env.DB.prepare(
      'SELECT message, submit_count FROM access_requests',
    ).first<{
      message: string;
      submit_count: number;
    }>();
    expect(row?.submit_count).toBe(2);
    expect(row?.message).toBe(input.message);
    expect(mailer.sent).toHaveLength(2);
  });
});
