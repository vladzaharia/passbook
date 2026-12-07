import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { ACCESS_COPY } from '../../../shared/copy/access.ts';
import { TURNSTILE_ACCESS_ACTION } from '../../../shared/turnstile.ts';
import { createApp } from '../../app.ts';
import type { AppEnv } from '../../platform/env.ts';
import { siteverifyPass } from '../auth/turnstile-test-stub.ts';
import { resetKickMemo } from '../webhooks/kick.ts';

const ORIGIN = 'https://passbook.mobile';
const app = createApp({ stores: fakeAuth(ORIGIN).stores });
// A write request kicks webhook delivery at most once a second and otherwise sleeps out the window for real.
const request = (...args: Parameters<typeof app.request>) => {
  resetKickMemo();
  return app.request(...args);
};

const VALID = {
  name: 'Maya Lin',
  email: 'Maya@Studio.example',
  org: 'Studio <b>Lin</b>',
  purpose: 'Memberships',
  size: 'under-500',
  message: 'Line one\r\nLine <script>two</script>',
};

type Sent = { to: string; replyTo?: string; subject: string; html: string; text: string };

async function setup(over: Partial<AppEnv> = {}) {
  const sent: Sent[] = [];
  const env = await makeEnv({
    ACCESS_REQUEST_EMAIL: 'inbox@passbook.example',
    RL_ACCESS: fakeRateLimiter({ limit: 100 }),
    RL_ACCESS_ALL: fakeRateLimiter({ limit: 100 }),
    EMAIL: {
      send: async (m: Sent) => {
        sent.push(m);
        return { messageId: `m-${sent.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
    ...over,
  });
  const post = (
    body: unknown,
    options: { json?: boolean; headers?: Record<string, string> } = {},
  ) => {
    const withToken = options.json
      ? { turnstileToken: 'tok', ...(body as object) }
      : { 'cf-turnstile-response': 'tok', ...(body as object) };
    return request(
      `${ORIGIN}/access`,
      {
        method: 'POST',
        headers: {
          'content-type': options.json ? 'application/json' : 'application/x-www-form-urlencoded',
          origin: ORIGIN,
          ...options.headers,
        },
        body: options.json
          ? JSON.stringify(withToken)
          : new URLSearchParams(withToken as Record<string, string>).toString(),
      },
      env,
    );
  };
  return { sent, post, env };
}

const form = (over: Record<string, string> = {}) => ({
  name: VALID.name,
  email: VALID.email,
  org: VALID.org,
  purpose: VALID.purpose,
  size: VALID.size,
  message: VALID.message,
  ...over,
});

const storedCount = async (env: AppEnv) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM access_requests').first<{ n: number }>())?.n;

/** Every line the Worker wrote to its logs while `act` ran. */
async function logged(act: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const spies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    }),
  );
  await act();
  for (const spy of spies) spy.mockRestore();
  return lines.join('\n');
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM access_requests').run();
  vi.stubGlobal('fetch', async () => siteverifyPass(TURNSTILE_ACCESS_ACTION));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /access', () => {
  it('a form post mails the inbox and redirects 303 to /access/sent', async () => {
    const { sent, post } = await setup();
    const res = await post(form());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/access/sent');
    expect(sent).toHaveLength(1);
    const mail = sent[0] as Sent;
    expect(mail.to).toBe('inbox@passbook.example');
    expect(mail.replyTo).toBe('maya@studio.example');
    expect(mail.subject).toBe('Access request: Studio <b>Lin</b>');
    expect(mail.html).toContain('Studio &lt;b&gt;Lin&lt;/b&gt;');
    expect(mail.html).toContain('Line &lt;script&gt;two&lt;/script&gt;');
    expect(mail.html).not.toContain('<script>two');
    expect(mail.text).toContain('Line one\nLine <script>two</script>');
  });

  it('a JSON post answers 204', async () => {
    const { sent, post } = await setup();
    const res = await post(
      { ...VALID, message: '' },
      { json: true, headers: { accept: 'application/json' } },
    );
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['name', { name: '  ' }],
    ['name', { name: 'x'.repeat(121) }],
    ['email', { email: 'not-an-address' }],
    ['email', { email: 'a@b' }],
    ['org', { org: '' }],
    ['org', { org: 'x'.repeat(161) }],
    ['purpose', { purpose: 'Spam' }],
    ['purpose', { purpose: undefined }],
    ['message', { message: 'x'.repeat(601) }],
  ])('JSON %s invalid answers 422 and sends nothing', async (field, over) => {
    const { sent, post } = await setup();
    const res = await post({ ...VALID, ...over }, { json: true });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { issues?: { path: string }[] };
    expect(body.issues?.map((i) => i.path)).toContain(field);
    expect(sent).toHaveLength(0);
  });

  it('a form post with an invalid field gets the HTML error page', async () => {
    const { sent, post } = await setup();
    const res = await post(form({ email: 'nope' }), { headers: { accept: 'text/html' } });
    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('Enter a valid email address.');
    expect(sent).toHaveLength(0);
  });

  it('the select posts as "purpose"', async () => {
    const { sent, post } = await setup();
    expect((await post(form({ purpose: 'Something else' }))).status).toBe(303);
    expect(sent[0]?.text).toContain('For: Something else');
  });

  it('a long valid entry in Cyrillic posts as a form but not as JSON over 4 KB', async () => {
    const { sent, post } = await setup();
    const long = {
      name: 'Я'.repeat(120),
      org: 'Я'.repeat(160),
      message: 'Я'.repeat(600),
    };
    // Percent-encoded, this is far over 4 KB.
    expect((await post(form(long))).status).toBe(303);
    expect(sent).toHaveLength(1);
    expect((await post({ ...VALID, junk: 'x'.repeat(5000) }, { json: true })).status).toBe(413);
  });

  it('a form post over 12 KB gets the error page with a link back', async () => {
    const { sent, post } = await setup();
    const res = await post(form({ junk: 'x'.repeat(13000) }), {
      headers: { accept: 'text/html' },
    });
    expect(res.status).toBe(413);
    const html = await res.text();
    expect(html).toContain(ACCESS_COPY.tooLarge);
    expect(html).toContain('href="/access"');
    expect(sent).toHaveLength(0);
  });

  it('a filled honeypot answers success and sends nothing', async () => {
    const { sent, post } = await setup();
    const res = await post(form({ website: 'https://spam.example' }));
    expect(res.status).toBe(303);
    const json = await post({ ...VALID, website: 'x' }, { json: true });
    expect(json.status).toBe(204);
    expect(sent).toHaveLength(0);
  });

  it('429 from the per-network limiter', async () => {
    const { sent, post } = await setup({ RL_ACCESS: fakeRateLimiter({ limit: 1 }) });
    expect((await post(form())).status).toBe(303);
    const res = await post(form(), { headers: { accept: 'text/html' } });
    expect(res.status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it('429 from the overall limiter', async () => {
    const { sent, post } = await setup({ RL_ACCESS_ALL: fakeRateLimiter({ limit: 0 }) });
    const res = await post({ ...VALID }, { json: true });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(sent).toHaveLength(0);
  });

  it('a cross-origin post is 403', async () => {
    const { sent, post } = await setup();
    const res = await post(form(), {
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    });
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('refuses a JSON body over 4 KB, a form over 12 KB and an unknown content type', async () => {
    const { post, env } = await setup();
    expect((await post({ ...VALID, message: 'x'.repeat(5000) }, { json: true })).status).toBe(413);
    expect((await post(form({ message: 'x'.repeat(13000) }))).status).toBe(413);
    const res = await request(
      `${ORIGIN}/access`,
      { method: 'POST', headers: { 'content-type': 'text/plain', origin: ORIGIN }, body: 'x' },
      env,
    );
    expect(res.status).toBe(415);
  });

  it('a missing EMAIL binding still stores and answers success', async () => {
    const { post, env } = await setup({ EMAIL: undefined as never });
    expect((await post(VALID, { json: true })).status).toBe(204);
    expect((await post(form(), { headers: { accept: 'text/html' } })).status).toBe(303);
    expect(await storedCount(env)).toBe(1);
  });

  it.each(['', 'nope'])('an invalid recipient %j stores and sends nothing', async (to) => {
    const { sent, post, env } = await setup({ ACCESS_REQUEST_EMAIL: to });
    expect((await post(VALID, { json: true })).status).toBe(204);
    expect(sent).toHaveLength(0);
    expect(await storedCount(env)).toBe(1);
  });

  it('a failed send still answers success with the request stored', async () => {
    const { post, env } = await setup({
      EMAIL: {
        send: async () => {
          throw new Error('provider echoed Maya Lin');
        },
      } as unknown as AppEnv['EMAIL'],
    });
    expect((await post(VALID, { json: true })).status).toBe(204);
    expect(await storedCount(env)).toBe(1);
  });

  it('a store failure answers 503 ACCESS_STORE_UNAVAILABLE and mails nothing', async () => {
    const { sent, post } = await setup({ DB: undefined as never });
    const res = await post(VALID, { json: true });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('ACCESS_STORE_UNAVAILABLE');
    expect(sent).toHaveLength(0);
  });

  it('a resubmit mails again, marked as a repeat, and stores one row', async () => {
    const { sent, post, env } = await setup();
    await post(VALID, { json: true });
    await post({ ...VALID, message: 'changed', org: 'Other Org' }, { json: true });
    expect(await storedCount(env)).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.text).toMatch(/again|repeat/i);
    expect(sent[1]?.text).toContain('2 times');
    expect(sent[1]?.text).not.toContain('changed');
    expect(sent[1]?.text).not.toContain('Other Org');
    expect(sent[1]?.text).toContain(VALID.org);
  });

  it('logs codes and purposes, never a submitted value', async () => {
    const { post } = await setup({
      EMAIL: {
        send: async () => {
          throw new Error('provider echoed Maya Lin maya@studio.example');
        },
      } as unknown as AppEnv['EMAIL'],
    });
    const out = await logged(async () => {
      await post(VALID, { json: true });
      await post({ ...VALID, email: 'maya@studio' }, { json: true });
      await post({ ...VALID, website: 'x' }, { json: true });
    });
    expect(out).toContain('marketing.access_failed');
    expect(out).toContain('ACCESS_MAIL_FAILED');
    expect(out).toContain('marketing.access_invalid');
    expect(out).toContain('marketing.access_trap');
    for (const secret of ['Maya', 'maya@', 'studio', 'Studio', 'Line one', 'script', 'echoed']) {
      expect(out).not.toContain(secret);
    }
  });

  it('logs a stored request by id only', async () => {
    const { post } = await setup();
    const out = await logged(async () => post(VALID, { json: true }));
    const line = out.split('\n').find((l) => l.includes('marketing.access_stored')) ?? '';
    expect(JSON.parse(line)).toMatchObject({ code: 'ACCESS_STORED', resubmit: false });
    expect(out).not.toMatch(/Maya|studio|Line one/i);
  });

  const rawPost = (
    env: AppEnv,
    headers: Record<string, string>,
    body = { 'cf-turnstile-response': 'tok', ...form() },
  ) =>
    request(
      `${ORIGIN}/access`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
        body: new URLSearchParams(body).toString(),
      },
      env,
    );

  it('refuses a post with no Origin and no Sec-Fetch-Site, and one from same-site', async () => {
    const { sent, env } = await setup();
    expect((await rawPost(env, {})).status).toBe(403);
    expect((await rawPost(env, { 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await rawPost(env, { 'sec-fetch-site': 'same-origin' })).status).toBe(303);
    expect(sent).toHaveLength(1);
  });

  it('a missing RL_ACCESS binding answers 503', async () => {
    const { sent, post } = await setup({ RL_ACCESS: undefined as never });
    expect((await post(VALID, { json: true })).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('an oversized declared Content-Length answers 413', async () => {
    const { post } = await setup();
    const res = await post(form(), { headers: { 'content-length': '99999' } });
    expect(res.status).toBe(413);
  });

  it.each(['A\rB', 'A\nB', 'A\u0000B', 'A\u202eB', 'A\u200bB'])(
    'a hidden character in organization or name is refused: %j',
    async (value) => {
      const { sent, post } = await setup();
      expect((await post({ ...VALID, org: value }, { json: true })).status).toBe(422);
      expect((await post({ ...VALID, name: value }, { json: true })).status).toBe(422);
      expect(sent).toHaveLength(0);
    },
  );

  it('a message keeps line breaks and tabs but not invisible marks', async () => {
    const { sent, post } = await setup();
    expect((await post({ ...VALID, message: 'a\n\tb' }, { json: true })).status).toBe(204);
    for (const bad of ['a\u0000b', 'a\u202eb', 'a\u200bb']) {
      expect((await post({ ...VALID, message: bad }, { json: true })).status).toBe(422);
    }
    expect(sent).toHaveLength(1);
  });

  it('ignores a __proto__ key', async () => {
    const { sent, env } = await setup();
    const body = JSON.stringify({ turnstileToken: 'tok', ...VALID, message: '' }).replace(
      '{',
      '{"__proto__":{"purpose":"Spam"},',
    );
    const res = await request(
      `${ORIGIN}/access`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body,
      },
      env,
    );
    expect(res.status).toBe(204);
    expect(sent[0]?.text).toContain('For: Memberships');
  });

  it('does not read a "for" field', async () => {
    const { sent, post } = await setup();
    const { purpose: _purpose, ...rest } = form();
    expect((await post({ ...rest, for: 'Memberships' }, { json: true })).status).toBe(422);
    expect(sent).toHaveLength(0);
  });

  it('junk requests do not use the site-wide limit', async () => {
    const all = fakeRateLimiter({ limit: 100 });
    const { post, env } = await setup({ RL_ACCESS_ALL: all });
    await post({ ...VALID, email: 'bad' }, { json: true });
    await post({ ...VALID, website: 'x' }, { json: true });
    await request(
      `${ORIGIN}/access`,
      { method: 'POST', headers: { 'content-type': 'text/plain', origin: ORIGIN }, body: 'x' },
      env,
    );
    expect(all.counts.size).toBe(0);
    await post(VALID, { json: true });
    expect(all.counts.get('access:all')).toBe(1);
  });

  it('a filled honeypot with a bad email answers 422 like any bad email', async () => {
    const { sent, post } = await setup();
    const res = await post({ ...VALID, email: 'bad', website: 'x' }, { json: true });
    expect(res.status).toBe(422);
    expect(sent).toHaveLength(0);
  });

  it('a form post that could not be stored says so and links back to /access', async () => {
    const { post } = await setup({ DB: undefined as never });
    const res = await post(form(), { headers: { accept: 'text/html' } });
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain('Your request was not sent. Email support@passbook.mobile.');
    expect(html).toContain('href="/access"');
    expect(html).not.toContain('My passes');
    const limited = await setup({ RL_ACCESS: fakeRateLimiter({ limit: 0 }) });
    const res2 = await limited.post(form(), { headers: { accept: 'text/html' } });
    expect(res2.status).toBe(429);
    const html2 = await res2.text();
    expect(html2).toContain('Too many requests. Try again in a minute.');
    expect(html2).toContain('href="/access"');
    expect(res2.headers.get('retry-after')).toMatch(/^\d+$/);
  });
});

describe('POST /access Turnstile', () => {
  const stub = (res: Response) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return res.clone();
    });
    return calls;
  };

  it('refuses a request with no token before any check or charge', async () => {
    const calls = stub(siteverifyPass(TURNSTILE_ACCESS_ACTION));
    const limit = vi.fn(async () => ({ success: true }));
    const { sent, env } = await setup({
      RL_ACCESS_ALL: { limit } as unknown as AppEnv['RL_ACCESS_ALL'],
    });
    const res = await request(
      `${ORIGIN}/access`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify(VALID),
      },
      env,
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('TURNSTILE_FAILED');
    expect(calls).toHaveLength(0);
    expect(limit).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('refuses a failed verdict and a wrong action without charging the site-wide cap', async () => {
    for (const verdict of [
      siteverifyPass(TURNSTILE_ACCESS_ACTION, false),
      siteverifyPass('join'),
    ]) {
      stub(verdict);
      const limit = vi.fn(async () => ({ success: true }));
      const { sent, env } = await setup({
        RL_ACCESS_ALL: { limit } as unknown as AppEnv['RL_ACCESS_ALL'],
      });
      const res = await request(
        `${ORIGIN}/access`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ ...VALID, turnstileToken: 'tok' }),
        },
        env,
      );
      expect(res.status).toBe(403);
      expect(limit).not.toHaveBeenCalled();
      expect(sent).toHaveLength(0);
    }
  });

  it('a form post without the widget field gets the failure page', async () => {
    stub(siteverifyPass(TURNSTILE_ACCESS_ACTION));
    const { sent, env } = await setup();
    const res = await request(
      `${ORIGIN}/access`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
        body: new URLSearchParams(form()).toString(),
      },
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.text()).toContain(ACCESS_COPY.verify);
    expect(sent).toHaveLength(0);
  });
});
