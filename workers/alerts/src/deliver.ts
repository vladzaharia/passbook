import { ALERT_CODES } from '../../../src/shared/alert-codes.ts';
import type { AlertsEnv } from './types.ts';

const FROM = { name: 'PassBook alerts', email: 'delivery@passbook.mobile' };
const WEBHOOK_TIMEOUT_MS = 5000;

export interface Message {
  kind: 'first' | 'digest' | 'storm';
  code: string;
  worker: string;
  count: number;
  firstAt: number;
  lastAt: number;
  fields: Record<string, string>;
  /** A digest of a window whose first mail never went out (the hourly budget skipped it). */
  neverMailed?: boolean;
}

/** Returns the stable codes of what failed. Never addresses, urls or provider messages. */
export type Deliver = (message: Message, recipients: string[]) => Promise<string[]>;

const stamp = (ms: number) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(ms));

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function formatMessage(m: Message): { subject: string; text: string; html: string } {
  if (m.kind === 'storm') {
    const text =
      'Alert storm: the hourly send limit is reached. The rest arrive in the next digest.';
    return {
      subject: 'PassBook alert: alert storm',
      text,
      html: `<p>${escapeHtml(text)}</p>`,
    };
  }
  const rule = ALERT_CODES.find(
    (r) => r.code === m.code && (r.worker === m.worker || r.worker === '*'),
  );
  const lines = [
    m.kind !== 'digest'
      ? m.code
      : m.neverMailed
        ? `${m.code}: first report, ${m.count} since ${stamp(m.firstAt)}`
        : `${m.code}: ${m.count} more since ${stamp(m.firstAt)}`,
    `Worker: ${m.worker}`,
    `Count: ${m.count}`,
    `First: ${stamp(m.firstAt)}`,
    `Last: ${stamp(m.lastAt)}`,
    ...Object.entries(m.fields).map(([k, v]) => `${oneLine(k)}: ${oneLine(v)}`),
    ...(rule?.runbook ? [`Runbook: docs/runbooks/${rule.runbook}.md`] : []),
    `Workers Logs: filter code = ${m.code}`,
  ];
  const text = lines.join('\n');
  return {
    subject: `PassBook alert: ${m.code} (${m.worker})${m.kind === 'digest' && !m.neverMailed ? ` +${m.count}` : ''}`,
    text,
    html: `<pre>${escapeHtml(text)}</pre>`,
  };
}

export function createDelivery(
  env: Pick<AlertsEnv, 'EMAIL' | 'ALERT_WEBHOOK_URL'>,
  fetchFn: typeof fetch = fetch,
): Deliver {
  const webhook = env.ALERT_WEBHOOK_URL?.startsWith('https://') ? env.ALERT_WEBHOOK_URL : null;
  return async (message, recipients) => {
    if (recipients.length === 0 && !webhook) return ['ALERTS_NO_RECIPIENTS'];
    const failed: string[] = [];
    const { subject, text, html } = formatMessage(message);
    let mailFailed = false;
    for (const to of recipients) {
      try {
        await env.EMAIL.send({ from: FROM, to, subject, text, html });
      } catch {
        mailFailed = true;
      }
    }
    if (mailFailed) failed.push('ALERTS_MAIL_FAILED');
    if (webhook) {
      try {
        const res = await fetchFn(webhook, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          redirect: 'manual',
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
          body: JSON.stringify({
            code: message.code,
            worker: message.worker,
            count: message.count,
            firstAt: message.firstAt,
            lastAt: message.lastAt,
            kind: message.kind,
          }),
        });
        await res.body?.cancel();
        if (!res.ok) failed.push('ALERTS_WEBHOOK_FAILED');
      } catch {
        failed.push('ALERTS_WEBHOOK_FAILED');
      }
    }
    return failed;
  };
}
