import type { CorrectionField } from '@/shared/contracts/person-corrections.ts';
import { BirthDateSchema, type PostalAddress } from '@/shared/contracts/person-details.ts';
import type { DocumentRead } from './document-read.ts';

export interface Draft {
  fullName: string;
  date: string;
  address: Partial<PostalAddress>;
  mailing: Partial<PostalAddress>;
}

export function draftFor(fields: CorrectionField[], read?: DocumentRead): Draft {
  return {
    date: fields.includes('birth_date') ? (read?.birthDate ?? '') : '',
    fullName: fields.includes('full_name') && !read?.truncated ? (read?.fullName ?? '') : '',
    address: fields.includes('address') ? (read?.address ?? {}) : {},
    mailing: fields.includes('mailing_address')
      ? (read?.mailingAddress ??
        (!fields.includes('address') && !read?.residenceOnly ? read?.address : undefined) ??
        {})
      : {},
  };
}

function clean(address: Partial<PostalAddress>) {
  return Object.fromEntries(Object.entries(address).filter(([, v]) => v.trim()));
}

// This is the only projection from the review form to the network.
export function observedValues(fields: CorrectionField[], draft: Draft) {
  return {
    ...(fields.includes('birth_date') ? { observedDate: draft.date } : {}),
    ...(fields.includes('full_name') ? { observedFullName: draft.fullName } : {}),
    ...(fields.includes('address') ? { observedAddress: clean(draft.address) } : {}),
    ...(fields.includes('mailing_address') ? { observedMailingAddress: clean(draft.mailing) } : {}),
  };
}

export function reviewEvidence(read: DocumentRead, importing: boolean): DocumentRead {
  if (importing) return read;
  const { kind, issuingCountry, birthDate, expiryDate, expiryYYMMDD, expiryYYMM } = read;
  return { kind, issuingCountry, birthDate, expiryDate, expiryYYMMDD, expiryYYMM, fields: [] };
}

export function expiryLabel(read?: DocumentRead) {
  if (read?.expiryYYMMDD) return 'Passport expiry';
  if (read?.expiryYYMM) return 'Card expiry';
  return 'Evidence valid until (UTC)';
}

export function expiryError(expiry: string, read: DocumentRead | undefined, now: number) {
  if (!expiry) return;
  if (!BirthDateSchema.safeParse(expiry).success || Date.parse(`${expiry}T00:00:00Z`) <= now)
    return 'Check the expiry date.';
  if (read?.expiryDate && expiry > read.expiryDate)
    return 'Use a date within the document’s validity.';
  const partial = read?.expiryYYMMDD ?? read?.expiryYYMM;
  if (!partial) return;
  // Two-digit years repeat. A date closer to the previous century needs manual review.
  const years = Number(expiry.slice(0, 4)) - new Date(now).getUTCFullYear();
  if (years >= 50 || !expiry.slice(2).replaceAll('-', '').startsWith(partial))
    return 'Enter the full expiry date printed on the document.';
  return undefined;
}
