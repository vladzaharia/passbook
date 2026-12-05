/**
 * The shapes of a capability URL or a token, in one list: the logger redacts them, the print
 * credential guard refuses them, and the paper binder keeps them off a ticket. Public routes are
 * `src/worker/app-routes-public.ts`; a token path takes 12 or more token characters, so "Hall A/B/Center"
 * still prints.
 */

const TOKEN = '[A-Za-z0-9_.~-]{12,}';

/** `[pattern, replacement]` pairs. Every pattern is global, so use `hasCapability` to test. */
export const CAPABILITY_SHAPES: [RegExp, string][] = [
  // /p/, /b/, /d/, /j/, /t/, /w/, /w/i/, /join/, /invite/ and /preview/ tokens.
  [new RegExp(`(\\/(?:preview|join|invite|p|b|d|j|t|w\\/i|w)\\/)${TOKEN}`, 'gi'), '$1[redacted]'],
  // The developer invitation link: /invite#<kind>_<token> (the token rides in the fragment).
  [/(\/invite#)[a-z]_[A-Za-z0-9_-]{32,}/gi, '$1[redacted]'],
  // The print claim link: /a#<token> (the print code rides in the fragment).
  [/(\/a#)[A-Za-z0-9_.~-]{6,}/gi, '$1[redacted]'],
  // The claim grant: /print-claims/<grant>/pass.pkpass and /google.
  [/(\/print-claims\/)[A-Za-z0-9_.~-]{12,}/gi, '$1[redacted]'],
  // ?t=, ?sig=, ?code= and the other query tokens. Print checks also refuse a code link carrying session=, pwd= or jwt=, even with a harmless value.
  [
    /((?:[?&]|%3F|%26)(?:[a-z_-]*token|[a-z_-]*secret|api[-_]?key|password|signature|x-amz-[a-z-]+|x-goog-[a-z-]+|[a-z_-]*(?:signature|credential)|jwt|session|pwd|t|code|key|state|sig|exp|p|m)(?:=|%3D))[^&\s"]+/gi,
    '$1[redacted]',
  ],
  // Credentials in a URL: https://user:pass@host.
  [/(\/\/)[^\s/@:?#]+(?::[^\s/@?#]+)?@/g, '$1[redacted]@'],
  // The badge setup code, in a fragment or a query.
  [/((?:[#?&]|%23|%26|%3F)setup[-_]?code(?:=|%3D))[^&%\s"#]+/gi, '$1[redacted]'],
  // The scanner pairing fragment.
  [/#pair=[^&\s"]+/gi, '#pair=[redacted]'],
  // API keys, scanner, try and CLI tokens, webhook secrets.
  [/(wlt|wls|pbp|pbo)_[A-Za-z0-9_-]+/gi, '$1_[redacted]'],
  [/pbtry_[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/gi, 'pbtry_[redacted]'],
  [/pbcli_[A-Za-z0-9_-]+/gi, 'pbcli_[redacted]'],
  [/pb_(?:live|test)_[A-Za-z0-9_-]+/gi, 'pb_[redacted]'],
  [/whsec_[\w-]+/gi, 'whsec_[redacted]'],
];

/** The claim link, which is allowed as the claim QR only (print designs 01 4.3). */
export const CLAIM_LINK = /\/a#[2-9CFHJKMPRTVWX]{32}(?![2-9CFHJKMPRTVWX])/i;

/** The wallet web service (its paths carry a pass serial) and the wallet image route. Refused on paper; logs keep the path. */
const ROUTE_ONLY = /\/wallet\/v1(?:\/|$)|\/w\/i\//i;

const probes = [
  ...CAPABILITY_SHAPES.map(([re]) => new RegExp(re.source, re.flags.replace('g', ''))),
  ROUTE_ONLY,
];

/** Whether the text holds a capability URL or token. */
export const hasCapability = (text: string): boolean => probes.some((re) => re.test(text));
