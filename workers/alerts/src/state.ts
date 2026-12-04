import { DurableObject } from 'cloudflare:workers';
import { createDelivery } from './deliver.ts';
import { AlertEngine } from './engine.ts';
import type { AlertsEnv, AlertsHealth, Hit } from './types.ts';

const parseTo = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

const logCode = (event: string, code: string): void => {
  // biome-ignore lint/suspicious/noConsole: the Worker's only log exit; a stable code, never an address or url
  console.error(JSON.stringify({ level: 'error', event, at: Date.now(), code }));
};

/** The one SQLite-backed object holding windows, budget, recipients and heartbeats. */
export class AlertState extends DurableObject<AlertsEnv> {
  private readonly engine: AlertEngine;

  constructor(ctx: DurableObjectState, env: AlertsEnv) {
    super(ctx, env);
    this.engine = new AlertEngine(ctx.storage.sql, {
      deliver: createDelivery(env),
      alertTo: parseTo(env.ALERT_TO),
      hasWebhook: Boolean(env.ALERT_WEBHOOK_URL?.startsWith('https://')),
      log: logCode,
    });
  }

  ingest(hits: Hit[], producers: string[]): Promise<void> {
    return this.engine.ingest(hits, producers, Date.now());
  }

  digest(now: number): Promise<void> {
    return this.engine.digest(now);
  }

  setRecipients(emails: string[]): void {
    this.engine.setRecipients(emails, Date.now());
  }

  health(): AlertsHealth {
    return this.engine.health(Date.now());
  }
}
