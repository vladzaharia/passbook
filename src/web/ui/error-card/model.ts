import { type ErrorAudience, type ErrorCardCopy, errorCardCopy } from '@/shared/copy/error-card.ts';
import { type ErrorRow, resolve } from '@/shared/errors/slugs.ts';
import { supportCode } from '@/shared/support-code.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { formatTime as formatClock, formatDateTimeIn, formatZoneAbbr } from '../../lib/format.ts';

export type ErrorCardSize = 'auto' | 'sheet' | 'scanner' | 'column' | 'embedded' | 'inline';

export const SUPPORT_EMAIL = 'support@passbook.mobile';
export const STATUS_URL = '/developers/status';
export const ERRORS_URL = '/developers/errors';
const AUDIENCES: readonly ErrorAudience[] = ['console', 'holder', 'staff', 'developer'];
const SURFACE: Partial<Record<ErrorAudience, string>> = {
  console: 'Console',
  developer: 'Developers',
};
// A segment after one of these is a capability: never shown.
const CAPABILITY = new Set([
  'p',
  'join',
  'claim',
  'pair',
  'handoff',
  'invite',
  'magic',
  'verify',
  't',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ErrorCardOrg {
  name?: string | undefined;
  supportUrl?: string | undefined;
  supportEmail?: string | undefined;
}

export interface ErrorCardInput {
  /** A slug or an HTTP status; the slug wins. */
  slug?: string | undefined;
  status?: number | undefined;
  audience?: ErrorAudience | undefined;
  size?: ErrorCardSize | undefined;
  /** The app code ("not_found"); the table's code when absent. */
  code?: string | undefined;
  requestId?: string | undefined;
  /** Shown as Reference when the failure has no request id (made on this device). */
  clientRef?: string | undefined;
  /** The org's zone; America/Los_Angeles when absent. */
  timeZone?: string | undefined;
  path?: string | undefined;
  org?: ErrorCardOrg | undefined;
  build?: string | undefined;
  device?: string | undefined;
  /** Only a failure the server logged. Client-side failures never set it. */
  reported?: boolean | undefined;
  /** Seconds, or a time (ms) for the retry line. */
  retryMode?: ErrorRow['retry'] | null | undefined;
  retrySeconds?: number | undefined;
  retryUntil?: number | undefined;
  title?: string | undefined;
  sentence?: string | undefined;
}

export interface ErrorCardModel {
  row: ErrorRow;
  audience: ErrorAudience;
  size: ErrorCardSize;
  copy: ErrorCardCopy;
  title: string;
  sentence: string;
  status: number | null;
  code: string;
  statusLine: string;
  requestId: string;
  reference: string;
  supportCode: string;
  time: number;
  timeZone: string;
  timeText: string;
  path: string;
  org: ErrorCardOrg;
  surface: string | null;
  build: string;
  device: string;
  reported: boolean;
  retryMode: NonNullable<ErrorRow['retry']> | null;
  untilText: string;
  problem: Record<string, unknown> | null;
}

/** Path only: no query or hash, no capability segment, nothing that looks like an email or a token. */
export function safePath(path: string): string {
  const parts = (path.split(/[?#]/)[0] ?? '').split('/');
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i] ?? '';
    const afterCapability = seg !== '' && CAPABILITY.has(parts[i - 1] ?? '');
    const opaque = seg.length >= 20 && !UUID.test(seg);
    if (afterCapability || opaque || seg.includes('@') || seg.includes('%40')) parts[i] = '…';
  }
  return parts.join('/') || '/';
}

/** "Dec 5, 2026, 2:53 PM PST" on the org's clock; the default zone when the zone is not valid. */
export function formatTime(ms: number, timeZone: string, timeOnly = false): string {
  const at = (zone: string) =>
    `${timeOnly ? formatClock(ms, zone) : formatDateTimeIn(ms, zone)} ${formatZoneAbbr(ms, zone)}`;
  try {
    return at(timeZone);
  } catch {
    return at(DEFAULT_TIME_ZONE);
  }
}

const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => vars[key] ?? all);

export function buildModel(input: ErrorCardInput, time: number): ErrorCardModel {
  const row = resolve(input.slug ?? input.status ?? 'unknown');
  const audience = AUDIENCES.includes(input.audience as ErrorAudience)
    ? (input.audience as ErrorAudience)
    : 'console';
  const copy = errorCardCopy(row.slug, audience);
  const org = input.org ?? {};
  const status = input.status ?? row.code;
  const code = input.code || row.appCode;
  const timeZone = input.timeZone || DEFAULT_TIME_ZONE;
  const retryMode = input.retryMode === undefined ? (row.retry ?? null) : input.retryMode;
  const untilText = input.retryUntil == null ? '' : formatTime(input.retryUntil, timeZone, true);
  const vars = { time: untilText || 'the time on the status page', org: org.name || 'support' };
  const requestId = input.requestId ?? '';
  const sentence = fill(input.sentence ?? copy.sentence, vars);
  return {
    row,
    audience,
    size: input.size ?? 'auto',
    copy,
    title: fill(input.title ?? copy.title, vars),
    sentence,
    status,
    code,
    statusLine: `${status ? `${status} ` : ''}${code}`,
    requestId,
    reference: requestId ? '' : (input.clientRef ?? ''),
    supportCode:
      requestId || input.clientRef ? supportCode(requestId || (input.clientRef ?? '')) : '',
    time,
    timeZone,
    timeText: formatTime(time, timeZone),
    path: safePath(input.path ?? '/'),
    org,
    surface: SURFACE[audience] ?? null,
    build: (input.build ?? '').slice(0, 8),
    device: input.device ?? '',
    reported: input.reported === true,
    retryMode,
    untilText,
    problem:
      audience === 'developer'
        ? {
            type: `https://passbook.mobile${ERRORS_URL}/${code}`,
            title: copy.title,
            status: status ?? 0,
            code,
            detail: sentence,
            ...(requestId ? { requestId } : {}),
          }
        : null,
  };
}

/** Label, value, and whether the value is plain text (not an identifier). */
export function supportRows(m: ErrorCardModel): [string, string, boolean][] {
  if (m.audience === 'holder') return [['Time', m.timeText, true]];
  const rows: [string, string, boolean][] = [];
  if (m.audience !== 'developer') rows.push(['Status', m.statusLine, false]);
  if (m.requestId) rows.push(['Request', m.requestId, false]);
  if (m.reference) rows.push(['Reference', m.reference, false]);
  rows.push(['Time', m.timeText, true]);
  if (m.audience !== 'staff') rows.push(['Page', m.path, false]);
  if (m.device) rows.push(['Scanner', m.device, true]);
  if (m.org.name) rows.push(['Organization', m.org.name, true]);
  if (m.build) rows.push(['Build', m.build, false]);
  return rows;
}

/** What Copy details puts on the clipboard: never a token, an email or a capability URL. */
export function detailsText(m: ErrorCardModel): string {
  const lines = ['PassBook error details', `Status: ${m.statusLine}`];
  if (m.supportCode) lines.push(`Support code: ${m.supportCode}`);
  if (m.requestId) lines.push(`Request: ${m.requestId}`);
  if (m.reference) lines.push(`Reference: ${m.reference}`);
  lines.push(`Time: ${m.timeText}`, `Page: ${m.path}`);
  if (m.device) lines.push(`Scanner: ${m.device}`);
  if (m.org.name) lines.push(`Organization: ${m.org.name}`);
  if (m.surface) lines.push(`App: ${m.surface}`);
  if (m.build) lines.push(`Build: ${m.build}`);
  if (m.reported) lines.push('Reported: yes');
  if (m.problem) lines.push('', JSON.stringify(m.problem, null, 2));
  return lines.join('\n');
}

/** An org's support link, only when it opens a web page or a mail: never javascript: or data:. */
function safeSupportUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null;
  } catch {
    // Not a URL: no link rather than a broken one.
    return null;
  }
}

export function supportHref(m: ErrorCardModel): string | null {
  if (m.audience === 'holder') {
    const url = safeSupportUrl(m.org.supportUrl);
    if (url) return url;
    return m.org.supportEmail ? `mailto:${m.org.supportEmail}` : null;
  }
  if (m.audience === 'staff') return null;
  const subject = `PassBook error ${m.statusLine}${m.supportCode ? ` (${m.supportCode})` : ''}`;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(detailsText(m))}`;
}

/** Where a link action goes; null for an action that runs code. */
export function actionHref(m: ErrorCardModel, id: string, given?: string): string | null {
  if (given) return given;
  if (id === 'status')
    return m.audience === 'console' || m.audience === 'developer' ? STATUS_URL : null;
  if (id === 'support') return supportHref(m);
  if (id === 'docs') return `${ERRORS_URL}/${encodeURIComponent(m.code)}`;
  return null;
}

/** The build id the Worker put in the page, or ''. */
export function readBuildId(doc: Document = document): string {
  return doc.querySelector('meta[name="passbook-build"]')?.getAttribute('content') ?? '';
}
