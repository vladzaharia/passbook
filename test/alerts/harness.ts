import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { createDelivery, type Deliver, type Message } from '../../workers/alerts/src/deliver.ts';
import { AlertEngine } from '../../workers/alerts/src/engine.ts';

export const NOW = Date.UTC(2026, 11, 3, 14, 2, 0);
export const HOUR = 3_600_000;

export interface Rig {
  engine: AlertEngine;
  sent: { message: Message; to: string[] }[];
  logs: { event: string; code: string }[];
}

/** An engine over a throwaway Durable Object's SQLite storage; delivery is recorded, not sent. */
export async function withEngine(
  opts: { alertTo?: string[]; deliver?: Deliver; webhook?: boolean },
  body: (rig: Rig) => Promise<void>,
): Promise<void> {
  const stub = env.SCAN_HUB.getByName(`alerts-${crypto.randomUUID()}`);
  await runInDurableObject(stub, async (_instance, state) => {
    const sent: Rig['sent'] = [];
    const logs: Rig['logs'] = [];
    const engine = new AlertEngine(state.storage.sql, {
      deliver:
        opts.deliver ??
        (async (message, to) => {
          sent.push({ message, to });
          return [];
        }),
      alertTo: opts.alertTo ?? ['owner@example.test'],
      hasWebhook: opts.webhook ?? false,
      log: (event, code) => logs.push({ event, code }),
    });
    await body({ engine, sent, logs });
  });
}

export const hit = (
  code: string,
  worker = 'wallet',
  at = NOW,
  fields: Record<string, string> = {},
) => ({
  code,
  worker,
  at,
  fields,
});

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function fakeEmail(fail = false) {
  const mails: Mail[] = [];
  return {
    mails,
    EMAIL: {
      send: async (m: Mail) => {
        if (fail) throw new Error('smtp said owner@example.test is unreachable');
        mails.push(m);
        return { messageId: 'm' };
      },
    } as unknown as SendEmail,
  };
}

export const deliveryTo = (email: SendEmail, webhook?: string, fetchFn?: typeof fetch) =>
  createDelivery({ EMAIL: email, ALERT_WEBHOOK_URL: webhook }, fetchFn);

export const trace = (over: Partial<TraceItem> & { lines?: [string, unknown][] }): TraceItem => {
  const { lines, ...rest } = over;
  return {
    event: null,
    eventTimestamp: NOW,
    logs: (lines ?? []).map(([level, message]) => ({ timestamp: NOW, level, message: [message] })),
    exceptions: [],
    diagnosticsChannelEvents: [],
    scriptName: 'wallet',
    outcome: 'ok',
    executionModel: 'stateless',
    truncated: false,
    cpuTime: 1,
    wallTime: 1,
    ...rest,
  } as TraceItem;
};
