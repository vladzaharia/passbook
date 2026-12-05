/** PassBook's Terms and Privacy Policy: the labels and the canonical addresses every surface links. */

/** The site's canonical origin; the legal pages live on it whatever host a page is served from. */
export const LEGAL_ORIGIN = 'https://passbook.mobile';

export const LEGAL_LINKS = [
  { key: 'terms', label: 'Terms', url: `${LEGAL_ORIGIN}/terms` },
  { key: 'privacy', label: 'Privacy', url: `${LEGAL_ORIGIN}/privacy` },
] as const;

/** The two links as one plain line, for text emails and screens that cannot link out. */
export const LEGAL_LINKS_TEXT = LEGAL_LINKS.map((l) => `${l.label}: ${l.url}`);
