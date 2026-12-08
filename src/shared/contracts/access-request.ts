import { z } from 'zod';
import { LADDER } from '../catalog/types.ts';
import { ACCESS_COPY } from '../copy/access.ts';
import { strictEmail } from '../email.ts';
import { DEFAULT_TIME_ZONE } from '../time-zone.ts';
import { TimeZoneSchema } from './scan-base.ts';

/** The site's Request access form: stored, then mailed as a notice to PassBook's inbox. Not part of the public API. */

export const ACCESS_PURPOSES = [
  'Memberships',
  'Events and tickets',
  'Loyalty and stamps',
  'Visitors and staff',
  'Something else',
] as const;

export const ACCESS_ROLE_MAX = 120;
export const ACCESS_URL_MAX = 300;
export const ACCESS_SIZES = [
  'under-500',
  '500-5000',
  '5000-50000',
  'over-50000',
  'unsure',
] as const;
export type AccessSize = (typeof ACCESS_SIZES)[number];
export const ACCESS_PLANS = [...LADDER, 'unsure'] as const;
export type AccessPlan = (typeof ACCESS_PLANS)[number];
export const ACCESS_NAME_MAX = 120;
export const ACCESS_ORG_MAX = 160;
export const ACCESS_MESSAGE_MAX = 600;
export const ACCESS_FORM_MAX_BYTES = 4096;
/** A form post percent-encodes every non-ASCII byte, so a long valid entry in Cyrillic or CJK needs room. */
export const ACCESS_FORM_POST_MAX_BYTES = 12 * 1024;

/** Controls and invisible formatting (bidi overrides, zero-width marks) never belong in a name or organization. */
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
/** A message may break lines and indent, nothing else invisible. */
const HIDDEN_IN_MESSAGE = /[\p{Cf}\p{Cc}]/u;

/** A browser posts a textarea's line breaks as CRLF; count and store them as one character. */
const lines = (value: string) => value.replace(/\r\n?/g, '\n');

const oneLine = (max: number, message: string) =>
  z
    .string({ error: message })
    // Before the spaces collapse: a line break or tab inside the value is refused, not flattened.
    .refine((value) => !HIDDEN.test(value), message)
    .transform((value) => value.normalize('NFC').replace(/\s+/gu, ' ').trim())
    .pipe(z.string().min(1, message).max(max, message));

const optionalOneLine = (max: number, message: string) =>
  z
    .string()
    .optional()
    .transform((v) => v ?? '')
    .pipe(z.union([z.literal(''), oneLine(max, message)]))
    .transform((v) => (v === '' ? null : v));

/** Lenient: "example.com" becomes https://example.com; needs a dotted host; stored as the URL's origin and path. */
const orgUrl = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    const v = (raw ?? '').trim();
    if (v === '') return null;
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.username || u.password)
        throw new Error('url');
      const out = `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
      if (out.length > ACCESS_URL_MAX) throw new Error('url');
      return out;
    } catch {
      ctx.addIssue({ code: 'custom', message: ACCESS_COPY.orgUrl });
      return z.NEVER;
    }
  });

/** Cloudflare's documented maximum for a Turnstile response. */
export const ACCESS_TURNSTILE_TOKEN_MAX = 2048;

export const AccessRequestSchema = z.object({
  turnstileToken: z.string().min(1).max(ACCESS_TURNSTILE_TOKEN_MAX),
  name: oneLine(ACCESS_NAME_MAX, ACCESS_COPY.name),
  email: z.string({ error: ACCESS_COPY.email }).transform((value, ctx) => {
    const email = strictEmail(value);
    if (email === null) ctx.addIssue({ code: 'custom', message: ACCESS_COPY.email });
    return email ?? '';
  }),
  org: oneLine(ACCESS_ORG_MAX, ACCESS_COPY.org),
  role: optionalOneLine(ACCESS_ROLE_MAX, ACCESS_COPY.role),
  orgUrl,
  size: z.enum(ACCESS_SIZES, { error: ACCESS_COPY.size }),
  plan: z.enum(ACCESS_PLANS).catch('unsure'),
  /** Captured by the page; anything that is not an IANA zone falls back, never fails the submit. */
  timeZone: z
    .string()
    .optional()
    .transform((v) =>
      v !== undefined && TimeZoneSchema.safeParse(v).success ? v : DEFAULT_TIME_ZONE,
    ),
  purpose: z.enum(ACCESS_PURPOSES, { error: ACCESS_COPY.purpose }),
  message: z
    .string()
    .optional()
    .transform((value) => lines(value ?? '').trim())
    .pipe(
      z
        .string()
        .max(ACCESS_MESSAGE_MAX, ACCESS_COPY.message)
        .refine(
          (value) => !HIDDEN_IN_MESSAGE.test(value.replace(/[\n\t]/g, '')),
          ACCESS_COPY.message,
        ),
    ),
});

export type AccessRequest = Omit<z.infer<typeof AccessRequestSchema>, 'turnstileToken'>;
