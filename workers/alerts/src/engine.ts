import type { Deliver, Message } from './deliver.ts';
import { ruleFor } from './match.ts';
import type { AlertsHealth, Hit } from './types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SENDS_PER_HOUR = 12;
const DIGEST_BATCH = 50;
const KEEP_WINDOWS = 30 * DAY;
const KEEP_BUDGET = 2 * DAY;
const MAX_RECIPIENTS = 100;
const STALE_LIST = 2 * DAY;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EngineDeps {
  deliver: Deliver;
  alertTo: string[];
  hasWebhook: boolean;
  /** Logs a stable code only. */
  log: (event: string, code: string) => void;
}

type WindowRow = {
  count: number;
  first_at: number;
  last_at: number;
  fields: string;
  mailed_at: number | null;
  mailed_count: number;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS alert_windows (
    code TEXT NOT NULL, worker TEXT NOT NULL, window_start INTEGER NOT NULL,
    count INTEGER NOT NULL, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    fields TEXT NOT NULL DEFAULT '{}', mailed_at INTEGER, mailed_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (code, worker, window_start))`,
  'CREATE TABLE IF NOT EXISTS alert_budget (hour INTEGER PRIMARY KEY, sent INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS recipients (email TEXT PRIMARY KEY, synced_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS producers (worker TEXT PRIMARY KEY, last_day INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)',
];
const META_CODES = 'last_error_code';

/** Windows, digest, budget, recipients and heartbeats over one SQLite storage. SQL is synchronous, so a claim is atomic. */
export class AlertEngine {
  private readonly sql: SqlStorage;
  private readonly deps: EngineDeps;

  constructor(sql: SqlStorage, deps: EngineDeps) {
    this.sql = sql;
    this.deps = deps;
    for (const statement of SCHEMA) sql.exec(statement);
    sql.exec('CREATE TABLE IF NOT EXISTS meta_text (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }

  async ingest(hits: readonly Hit[], producers: readonly string[], now: number): Promise<void> {
    for (const worker of new Set(producers))
      this.sql.exec(
        'INSERT INTO producers (worker, last_day) VALUES (?, ?) ON CONFLICT(worker) DO UPDATE SET last_day = excluded.last_day',
        worker,
        Math.floor(now / DAY) * DAY,
      );
    const groups = new Map<
      string,
      { hit: Hit; windowStart: number; n: number; first: number; last: number }
    >();
    for (const hit of hits) {
      const rule = ruleFor(hit.code, hit.worker);
      if (!rule) continue;
      const at = hit.at || now;
      const windowStart =
        Math.floor(at / ((rule.windowMinutes ?? 60) * MINUTE)) *
        ((rule.windowMinutes ?? 60) * MINUTE);
      const key = `${hit.code}|${hit.worker}|${windowStart}`;
      const g = groups.get(key);
      if (g) {
        g.n += hit.n ?? 1;
        g.first = Math.min(g.first, at);
        g.last = Math.max(g.last, at);
      } else groups.set(key, { hit, windowStart, n: hit.n ?? 1, first: at, last: at });
    }
    for (const g of groups.values()) {
      const { code, worker } = g.hit;
      const threshold = ruleFor(code, worker)?.threshold ?? 1;
      const row = this.sql
        .exec<{ count: number; mailed_at: number | null }>(
          `INSERT INTO alert_windows (code, worker, window_start, count, first_at, last_at, fields)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(code, worker, window_start) DO UPDATE SET
             count = count + excluded.count,
             first_at = min(first_at, excluded.first_at),
             last_at = max(last_at, excluded.last_at),
             fields = excluded.fields
           RETURNING count, mailed_at`,
          code,
          worker,
          g.windowStart,
          g.n,
          g.first,
          g.last,
          JSON.stringify(g.hit.fields),
        )
        .one();
      if (row.count < threshold || row.mailed_at !== null) continue;
      const claimed = this.sql
        .exec<WindowRow>(
          `UPDATE alert_windows SET mailed_at = ?, mailed_count = count
           WHERE code = ? AND worker = ? AND window_start = ? AND mailed_at IS NULL AND count >= ?
           RETURNING count, first_at, last_at, fields, mailed_at, mailed_count`,
          now,
          code,
          worker,
          g.windowStart,
          threshold,
        )
        .toArray()[0];
      if (!claimed) continue;
      const slot = this.take(now);
      if (slot === 'send')
        await this.send(
          {
            kind: 'first',
            code,
            worker,
            count: claimed.count,
            firstAt: claimed.first_at,
            lastAt: claimed.last_at,
            fields: JSON.parse(claimed.fields),
          },
          now,
        );
      else {
        // Not mailed: leave the whole count for the next digest.
        this.sql.exec(
          'UPDATE alert_windows SET mailed_count = 0 WHERE code = ? AND worker = ? AND window_start = ?',
          code,
          worker,
          g.windowStart,
        );
        if (slot === 'storm') await this.send(this.storm(now), now);
      }
    }
  }

  /** Hourly: one digest per window that kept counting after its first mail, then retention. */
  async digest(now: number): Promise<void> {
    const rows = this.sql
      .exec<WindowRow & { code: string; worker: string; window_start: number }>(
        `SELECT code, worker, window_start, count, first_at, last_at, fields, mailed_at, mailed_count
         FROM alert_windows WHERE mailed_at IS NOT NULL AND count > mailed_count
         ORDER BY last_at LIMIT ?`,
        DIGEST_BATCH,
      )
      .toArray();
    for (const row of rows) {
      const slot = this.take(now);
      if (slot === 'storm') await this.send(this.storm(now), now);
      if (slot !== 'send') break;
      this.sql.exec(
        'UPDATE alert_windows SET mailed_count = ? WHERE code = ? AND worker = ? AND window_start = ?',
        row.count,
        row.code,
        row.worker,
        row.window_start,
      );
      await this.send(
        {
          kind: 'digest',
          code: row.code,
          worker: row.worker,
          count: row.count - row.mailed_count,
          firstAt: row.mailed_count === 0 ? row.first_at : (row.mailed_at ?? row.first_at),
          neverMailed: row.mailed_count === 0,
          lastAt: row.last_at,
          fields: JSON.parse(row.fields),
        },
        now,
      );
    }
    this.sql.exec('DELETE FROM alert_windows WHERE window_start < ?', now - KEEP_WINDOWS);
    this.sql.exec('DELETE FROM alert_budget WHERE hour < ?', now - KEEP_BUDGET);
  }

  setRecipients(emails: readonly string[], now: number): void {
    const clean = [
      ...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e))),
    ].slice(0, MAX_RECIPIENTS);
    // An empty list never replaces a real one: a broken sync must not silence the mail.
    if (
      clean.length === 0 &&
      this.sql.exec('SELECT 1 FROM recipients LIMIT 1').toArray().length > 0
    )
      return;
    this.sql.exec('DELETE FROM recipients');
    for (const email of clean)
      this.sql.exec('INSERT INTO recipients (email, synced_at) VALUES (?, ?)', email, now);
    this.setMeta('recipients_synced_at', now);
  }

  health(now: number): AlertsHealth {
    const meta = (key: string) =>
      this.sql.exec<{ value: number }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0]
        ?.value ?? null;
    return {
      recipients: this.recipients(now).length,
      recipientsSyncedAt: meta('recipients_synced_at'),
      hasAlertTo: this.deps.alertTo.length > 0,
      hasWebhook: this.deps.hasWebhook,
      lastErrorCode:
        this.sql
          .exec<{ value: string }>('SELECT value FROM meta_text WHERE key = ?', META_CODES)
          .toArray()[0]?.value ?? null,
      lastErrorAt: meta('last_error_at'),
      lastSentAt: meta('last_sent_at'),
      producers: this.sql
        .exec<{ worker: string; last_day: number }>(
          'SELECT worker, last_day FROM producers ORDER BY worker',
        )
        .toArray()
        .map((r) => ({ worker: r.worker, lastDay: r.last_day })),
    };
  }

  /** A synced list older than 48 hours is not trusted when `ALERT_TO` is set: only `ALERT_TO` is mailed. */
  private recipients(now: number): string[] {
    const syncedAt =
      this.sql
        .exec<{ value: number }>('SELECT value FROM meta WHERE key = ?', 'recipients_synced_at')
        .toArray()[0]?.value ?? null;
    if (this.deps.alertTo.length > 0 && (syncedAt === null || now - syncedAt > STALE_LIST))
      return [...this.deps.alertTo];
    const synced = this.sql
      .exec<{ email: string }>('SELECT email FROM recipients')
      .toArray()
      .map((r) => r.email);
    return [...new Set([...synced, ...this.deps.alertTo])];
  }

  private setMeta(key: string, value: number): void {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  /** The first 12 sends an hour go out, the 13th is the storm notice, later ones only count. */
  private take(now: number): 'send' | 'storm' | 'skip' {
    const hour = Math.floor(now / HOUR) * HOUR;
    const sent = this.sql
      .exec<{ sent: number }>(
        `INSERT INTO alert_budget (hour, sent) VALUES (?, 1)
         ON CONFLICT(hour) DO UPDATE SET sent = MIN(sent + 1, ?) RETURNING sent`,
        hour,
        SENDS_PER_HOUR + 2,
      )
      .one().sent;
    if (sent <= SENDS_PER_HOUR) return 'send';
    return sent === SENDS_PER_HOUR + 1 ? 'storm' : 'skip';
  }

  private storm(now: number): Message {
    return {
      kind: 'storm',
      code: 'ALERT_STORM',
      worker: '*',
      count: 0,
      firstAt: now,
      lastAt: now,
      fields: {},
    };
  }

  private async send(message: Message, now: number): Promise<void> {
    const failed = await this.deps.deliver(message, this.recipients(now));
    if (failed.length === 0) return void this.setMeta('last_sent_at', now);
    for (const code of failed) this.deps.log('alerts.delivery_failed', code);
    this.sql.exec(
      'INSERT INTO meta_text (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      META_CODES,
      failed[0] as string,
    );
    this.setMeta('last_error_at', now);
  }
}
