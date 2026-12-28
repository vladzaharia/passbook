import { BirthDateSchema, FullNameSchema } from '@/shared/contracts/person-details.ts';
import { type DocumentRead, DocumentReadSchema } from './document-read.ts';

// BC Teleplan 4.8, section 4.2.4, tables 7 and 8. The barcode does not identify card type.
// https://www2.gov.bc.ca/assets/gov/health/practitioner-pro/medical-services-plan/teleplan-ch4.pdf
function part(data: string, start: number, max: number) {
  const separator = data.indexOf('^', start);
  const end = separator >= start && separator < start + max ? separator : start + max;
  if (end > data.length || end === start) return null;
  return { value: data.slice(start, end), next: end + (end === separator ? 1 : 0) };
}

export function readBcId(data: string): DocumentRead | null {
  if (data.length > 512 || !data.startsWith('%BC')) return null;
  const track1End = data.indexOf('?');
  if (track1End < 0) return null;
  const track1 = data.slice(0, track1End);
  const city = part(track1, 3, 13);
  const name = city && part(track1, city.next, 35);
  const street = name && part(track1, name.next, 29);
  if (!city || !name || !street || street.next !== track1.length) return null;
  const parts = /^([^,$^]+),\$([^$^]+)$/.exec(name.value);
  const familyName = parts?.[1]?.trim();
  const givenNames = parts?.[2]?.trim();
  if (
    !familyName ||
    !givenNames ||
    !FullNameSchema.safeParse(familyName).success ||
    !FullNameSchema.safeParse(givenNames).success
  )
    return null;

  // The card number and track 3 include private values; validate framing but never return them.
  const tail = data.slice(track1End + 1);
  const track2 = /^;636028\d{1,13}=(\d{4})(\d{8})=\?/.exec(tail);
  if (!track2) return null;
  const track3 = tail.slice(track2[0].length);
  // The tail holds the personal health number, a check value and a variable security function.
  // Only read the fixed visible portion, never include tail bytes in the review.
  if (!/^_%0A[^?]{11} {16}[^?]{23} {16}[^?]{7,11}\?$/.test(track3)) return null;
  const expiryYYMM = track2[1];
  const rawBirth = track2[2];
  if (
    !expiryYYMM ||
    !rawBirth ||
    Number(expiryYYMM.slice(2)) < 1 ||
    Number(expiryYYMM.slice(2)) > 12
  )
    return null;
  const birthDate = `${rawBirth.slice(0, 4)}-${rawBirth.slice(4, 6)}-${rawBirth.slice(6)}`;
  if (!BirthDateSchema.safeParse(birthDate).success) return null;
  const postalCode = track3.slice(4, 15).trim();
  const appearance = [
    ['sex', 'Sex', track3.slice(31, 32)],
    ['height', 'Height (cm)', track3.slice(32, 35)],
    ['weight', 'Weight (kg)', track3.slice(35, 38)],
    ['hair', 'Hair color', track3.slice(38, 41)],
    ['eyes', 'Eye color', track3.slice(41, 44)],
  ] as const;
  const lines = street.value.split('$').map((s) => s.trim());
  const line1 = lines.shift();
  const line2 = lines.filter(Boolean).join(', ');
  const fullName = `${givenNames} ${familyName}`;
  const fields = [
    { code: 'issuer', label: 'Issuing jurisdiction', value: 'BC' },
    { code: 'familyName', label: 'Family name', value: familyName },
    { code: 'givenNames', label: 'Given names', value: givenNames },
    { code: 'birthDate', label: 'Birth date', value: birthDate },
    { code: 'expiryYYMM', label: 'Expiry (YYMM)', value: expiryYYMM },
    { code: 'street', label: 'Street', value: street.value.replaceAll('$', ' ').trim() },
    { code: 'city', label: 'City', value: city.value.trim() },
  ];
  if (postalCode) fields.push({ code: 'postalCode', label: 'Postal code', value: postalCode });
  for (const [code, label, raw] of appearance) {
    if (raw.trim()) fields.push({ code, label, value: raw.trim() });
  }
  const completeAddress = street.value.length < 29 && city.value.length < 13 && line1;
  const result = DocumentReadSchema.safeParse({
    kind: 'id',
    issuingCountry: 'CAN',
    birthDate,
    familyName,
    givenNames,
    expiryYYMM,
    fullName,
    ...(name.value.length === 35 && { truncated: true }),
    ...(completeAddress && {
      address: {
        line1,
        ...(line2 && { line2 }),
        city: city.value.trim(),
        region: 'BC',
        country: 'CA',
        ...(postalCode && { postalCode }),
      },
    }),
    fields,
  });
  return result.success ? result.data : null;
}
