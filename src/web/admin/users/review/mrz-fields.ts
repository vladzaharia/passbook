import { BirthDateSchema } from '@/shared/contracts/person-details.ts';
import type { DocumentRead } from './document-read.ts';
export function check(value: string, digit: string) {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const number = code === 60 ? 0 : code >= 65 ? code - 55 : code - 48;
    sum += number * (weights[i % 3] ?? 0);
  }
  return String(sum % 10) === digit;
}

function names(field: string) {
  const parts = field.replace(/<+$/, '').split('<<');
  const [primary, secondary] = parts;
  if (!primary || parts.length > 2 || parts.some((part) => !/^[A-Z]+(?:<[A-Z]+)*$/.test(part)))
    return null;
  const familyName = primary.replaceAll('<', ' ');
  const givenNames = secondary?.replaceAll('<', ' ');
  return {
    familyName,
    ...(givenNames ? { givenNames } : {}),
    fullName: givenNames ? `${givenNames} ${familyName}` : familyName,
    truncated: !field.endsWith('<'),
  };
}

// Validate the calendar without assigning a century. Unknown components can
// only be used for a name review, never to corroborate a printed birth date.
function validDate(value: string) {
  if (!/^(?:\d{2}|<<){3}$/.test(value)) return false;
  const year = value.slice(0, 2);
  const month = value.slice(2, 4);
  const day = value.slice(4);
  const maxDay =
    month === '<<'
      ? 31
      : [
          31,
          year === '<<' || Number(year) % 4 === 0 ? 29 : 28,
          31,
          30,
          31,
          30,
          31,
          31,
          30,
          31,
          30,
          31,
        ][Number(month) - 1];
  return maxDay !== undefined && (day === '<<' || (Number(day) >= 1 && Number(day) <= maxDay));
}

interface PassportFields {
  type: string;
  issuingCountry: string;
  number: string;
  nameField: string;
  nationality: string;
  birth: string;
  sex: string;
  expiry: string;
  optional: string[];
}

export function passportFields(data: PassportFields, printed: string): DocumentRead | null {
  const { type, issuingCountry, number, nameField, nationality, birth, sex, expiry, optional } =
    data;
  const name = names(nameField);
  if (
    !name ||
    number.startsWith('<') ||
    !validDate(birth) ||
    (printed !== '' &&
      (!BirthDateSchema.safeParse(printed).success ||
        birth !== printed.slice(2).replaceAll('-', ''))) ||
    !validDate(expiry)
  )
    return null;

  const fields = [
    {
      code: 'type',
      label: 'Document type',
      value: type === 'IP' ? 'Passport card (IP)' : type.replace('<', ''),
    },
    { code: 'issuer', label: 'Issuer', value: issuingCountry.replace(/<+$/, '') },
    { code: 'number', label: 'Passport number', value: number.replace(/<+$/, '') },
    { code: 'familyName', label: 'Primary name', value: name.familyName },
  ];
  if (name.givenNames)
    fields.push({ code: 'givenNames', label: 'Secondary names', value: name.givenNames });
  // ICAO 9303-4 §4.2.2.2 note f uses the UN affiliation in place of nationality.
  const unOfficial =
    (issuingCountry === 'UNO' || issuingCountry === 'UNA') &&
    (nationality === 'UNO' || nationality === 'UNA');
  fields.push(
    {
      code: 'nationality',
      label: unOfficial ? 'Official of' : 'Nationality',
      value: nationality === '<<<' ? 'Unspecified' : nationality.replace(/<+$/, ''),
    },
    printed
      ? { code: 'birthDate', label: 'Birth date', value: printed }
      : { code: 'birthDate', label: 'Birth date (YYMMDD)', value: birth.replaceAll('<', '?') },
    { code: 'sex', label: 'Sex', value: sex === '<' ? 'Unspecified' : sex },
    { code: 'expiry', label: 'Expiry (YYMMDD)', value: expiry },
  );
  for (const [index, part] of optional.entries()) {
    const value = part.replace(/<+$/, '');
    if (value)
      fields.push({
        code: index === 0 ? 'optional' : 'optional2',
        label: index === 0 ? 'Optional data' : 'Optional data 2',
        value,
      });
  }
  return {
    kind: 'passport',
    ...(printed ? { birthDate: printed } : {}),
    issuingCountry,
    expiryYYMMDD: expiry,
    ...name,
    fields,
  };
}
