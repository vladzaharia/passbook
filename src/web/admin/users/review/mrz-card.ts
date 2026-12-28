import type { DocumentRead } from './document-read.ts';
import { check, passportFields } from './mrz-fields.ts';

// ICAO Doc 9303-5 §4.2.2 note j. For a long number, the first optional
// field begins with the continuation, its check digit and a separator.
function cardNumber(top: string) {
  const first = top.slice(5, 14);
  const digit = top.charAt(14);
  const optional = top.slice(15);
  if (digit !== '<') return check(first, digit) ? { number: first, optional } : null;
  const continuation = /^([A-Z0-9]{1,13})([0-9])<([A-Z0-9<]*)$/.exec(optional);
  if (!continuation || first.endsWith('<')) return null;
  const [, rest, checkDigit, extra] = continuation;
  if (!rest || !checkDigit || extra === undefined) return null;
  const number = first + rest;
  return check(number, checkDigit) ? { number, optional: extra } : null;
}

// TD1 also covers ID cards. Only these passport card issuer/type combinations
// are supported. The US card number is C followed by eight digits (USCIS E-Verify).
export function parsePassportCard(
  top: string,
  middle: string,
  bottom: string,
  printed: string,
): DocumentRead | null {
  if (
    !/^IP(?:USA|IRL)[A-Z0-9<]{9}[0-9<][A-Z0-9<]{15}$/.test(top) ||
    !/^[0-9<]{6}[0-9][FM<][0-9]{7}[A-Z]{3}[A-Z0-9<]{11}[0-9]$/.test(middle) ||
    bottom.length !== 30
  )
    return null;

  const issuingCountry = top.slice(2, 5);
  const nationality = middle.slice(15, 18);
  const doc = cardNumber(top);
  const birth = middle.slice(0, 6);
  const expiry = middle.slice(8, 14);
  const composite = top.slice(5) + middle.slice(0, 7) + middle.slice(8, 15) + middle.slice(18, 29);
  if (
    !doc ||
    (issuingCountry === 'USA' && !/^C[0-9]{8}$/.test(doc.number)) ||
    nationality !== issuingCountry ||
    !check(birth, middle.charAt(6)) ||
    !check(expiry, middle.charAt(14)) ||
    !check(composite, middle.charAt(29))
  )
    return null;

  return passportFields(
    {
      type: 'IP',
      issuingCountry,
      number: doc.number,
      nameField: bottom,
      nationality,
      birth,
      sex: middle.charAt(7),
      expiry,
      optional: [doc.optional, middle.slice(18, 29)],
    },
    printed,
  );
}
