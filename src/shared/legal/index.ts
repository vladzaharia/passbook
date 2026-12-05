import privacy20261204 from './privacy/2026-12-04.json' with { type: 'json' };
import terms20261204 from './terms/2026-12-04.json' with { type: 'json' };
import type { LegalContent, LegalDoc, LegalManifest, LegalVersion } from './types.ts';

/**
 * Every published version of each document, newest first. To change the text, add a dated file under
 * terms/ or privacy/, list it here and move `current`; never edit a published file (legal.test.ts pins them).
 */
export const LEGAL: Record<LegalDoc, LegalManifest> = {
  terms: {
    doc: 'terms',
    name: 'Terms of Service',
    current: '2026-12-04',
    versions: [
      {
        date: '2026-12-04',
        effective: 'December 4, 2026',
        note: 'First version.',
        content: terms20261204 as LegalContent,
      },
    ],
  },
  privacy: {
    doc: 'privacy',
    name: 'Privacy Policy',
    current: '2026-12-04',
    versions: [
      {
        date: '2026-12-04',
        effective: 'December 4, 2026',
        note: 'First version.',
        content: privacy20261204 as LegalContent,
      },
    ],
  },
};

/** The version ids a person accepts today, for recording acceptance. */
export const LEGAL_CURRENT: Record<LegalDoc, string> = {
  terms: LEGAL.terms.current,
  privacy: LEGAL.privacy.current,
};

export const legalVersion = (doc: LegalDoc, date: string): LegalVersion | undefined =>
  LEGAL[doc].versions.find((v) => v.date === date);
