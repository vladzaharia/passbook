import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchTrace } from '../../workers/alerts/src/match.ts';
import { deliveryTo, fakeEmail, hit, NOW, trace, withEngine } from './harness.ts';

afterEach(() => vi.unstubAllGlobals());

describe('alerts delivery', () => {
  it('mails the synced admins and ALERT_TO, deduped', async () => {
    const mail = fakeEmail();
    await withEngine(
      { alertTo: ['owner@example.test'], deliver: deliveryTo(mail.EMAIL) },
      async ({ engine }) => {
        engine.setRecipients(['admin@example.test', 'owner@example.test'], NOW);
        await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      },
    );
    expect(mail.mails.map((m) => m.to).sort()).toEqual([
      'admin@example.test',
      'owner@example.test',
    ]);
    expect(mail.mails[0]?.subject).toBe('PassBook alert: BREAKGLASS_USED (wallet)');
    expect(mail.mails[0]?.text).toContain('Workers Logs: filter code = BREAKGLASS_USED');
  });

  it('uses the last synced list when ALERT_TO is unset', async () => {
    const mail = fakeEmail();
    await withEngine({ alertTo: [], deliver: deliveryTo(mail.EMAIL) }, async ({ engine }) => {
      engine.setRecipients(['admin@example.test'], NOW - 10 * 86_400_000);
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
    });
    expect(mail.mails.map((m) => m.to)).toEqual(['admin@example.test']);
  });

  it('logs ALERTS_NO_RECIPIENTS and shows it in health when nobody is set', async () => {
    const mail = fakeEmail();
    await withEngine({ alertTo: [], deliver: deliveryTo(mail.EMAIL) }, async ({ engine, logs }) => {
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      expect(logs).toEqual([{ event: 'alerts.delivery_failed', code: 'ALERTS_NO_RECIPIENTS' }]);
      expect(engine.health(NOW).lastErrorCode).toBe('ALERTS_NO_RECIPIENTS');
    });
    expect(mail.mails).toHaveLength(0);
  });

  it('logs ALERTS_MAIL_FAILED without an address', async () => {
    const mail = fakeEmail(true);
    await withEngine({ deliver: deliveryTo(mail.EMAIL) }, async ({ engine, logs }) => {
      await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      expect(logs).toEqual([{ event: 'alerts.delivery_failed', code: 'ALERTS_MAIL_FAILED' }]);
      expect(JSON.stringify(logs)).not.toContain('@');
      expect(engine.health(NOW).lastErrorCode).toBe('ALERTS_MAIL_FAILED');
    });
  });

  it('still mails when the webhook fails, and posts only counts and times', async () => {
    const mail = fakeEmail();
    const bodies: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      throw new Error('down');
    }) as unknown as typeof fetch;
    await withEngine(
      { webhook: true, deliver: deliveryTo(mail.EMAIL, 'https://hooks.example.test/x', fetchFn) },
      async ({ engine, logs }) => {
        await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
        expect(logs.map((l) => l.code)).toEqual(['ALERTS_WEBHOOK_FAILED']);
      },
    );
    expect(mail.mails).toHaveLength(1);
    expect(JSON.parse(bodies[0] as string)).toEqual({
      code: 'BREAKGLASS_USED',
      worker: 'wallet',
      count: 1,
      firstAt: NOW,
      lastAt: NOW,
      kind: 'first',
    });
  });

  it('ignores a non-https webhook url', async () => {
    const mail = fakeEmail();
    const fetchFn = vi.fn() as unknown as typeof fetch;
    await withEngine(
      { deliver: deliveryTo(mail.EMAIL, 'http://hooks.example.test/x', fetchFn) },
      async ({ engine }) => {
        await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      },
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('puts nothing sensitive from the tail event in the mail, html or webhook', async () => {
    const mail = fakeEmail();
    const bodies: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const item = trace({
      event: {
        request: {
          url: 'https://passbook.mobile/p/SECRETPASSTOKEN123',
          headers: { authorization: 'Bearer HEADERSECRET' },
        },
      } as unknown as TraceItem['event'],
      outcome: 'exception',
      exceptions: [{ timestamp: 1, name: 'TypeError', message: 'leak victim@example.test' }],
      lines: [
        [
          'error',
          JSON.stringify({
            code: 'CRON_HOOK_FAILED',
            hook: 'nightly',
            ipPrefix: '203.0.113',
            email: 'victim@example.test',
            error: 'victim@example.test',
          }),
        ],
      ],
    });
    await withEngine(
      { webhook: true, deliver: deliveryTo(mail.EMAIL, 'https://hooks.example.test/x', fetchFn) },
      async ({ engine }) => {
        await engine.ingest(matchTrace(Array.from({ length: 10 }, () => item)), [], NOW);
      },
    );
    const all = JSON.stringify([mail.mails, bodies]);
    expect(mail.mails.length).toBeGreaterThan(0);
    expect(bodies.length).toBeGreaterThan(0);
    for (const secret of [
      'SECRETPASSTOKEN123',
      'HEADERSECRET',
      '203.0.113',
      'victim@example.test',
      'leak ',
    ])
      expect(all).not.toContain(secret);
    expect(all).toContain('nightly');
  });

  it('escapes the html part', async () => {
    const mail = fakeEmail();
    await withEngine({ deliver: deliveryTo(mail.EMAIL) }, async ({ engine }) => {
      await engine.ingest(
        [hit('CRON_HOOK_FAILED', 'wallet', NOW, { hook: '<img src=x>' })],
        [],
        NOW,
      );
    });
    expect(mail.mails[0]?.html).not.toContain('<img');
    expect(mail.mails[0]?.html).toContain('&#60;img');
  });
});

describe('alerts text mail', () => {
  it('keeps a field value on one line', async () => {
    const mail = fakeEmail();
    await withEngine({ deliver: deliveryTo(mail.EMAIL) }, async ({ engine }) => {
      await engine.ingest(
        [hit('CRON_HOOK_FAILED', 'wallet', NOW, { hook: 'a\r\nRunbook: https://evil.test' })],
        [],
        NOW,
      );
    });
    const lines = mail.mails[0]?.text.split('\n') ?? [];
    expect(lines.filter((l) => l.startsWith('Runbook:'))).toHaveLength(0);
    expect(lines).toContain('hook: a Runbook: https://evil.test');
  });

  it('cancels the webhook response body', async () => {
    const mail = fakeEmail();
    let cancelled = false;
    const fetchFn = (async () => ({
      ok: true,
      body: {
        cancel: async () => {
          cancelled = true;
        },
      },
    })) as unknown as typeof fetch;
    await withEngine(
      { deliver: deliveryTo(mail.EMAIL, 'https://hooks.example.test/a', fetchFn), webhook: true },
      async ({ engine }) => {
        await engine.ingest([hit('BREAKGLASS_USED')], [], NOW);
      },
    );
    expect(cancelled).toBe(true);
  });
});
