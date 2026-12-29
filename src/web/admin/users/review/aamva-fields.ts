import { BirthDateSchema, PostalAddressSchema } from '@/shared/contracts/person-details.ts';
import { addressRegion, type issuerFor } from './aamva-issuers.ts';
import { type DocumentRead, DocumentReadSchema } from './document-read.ts';

const labels: Record<string, string> = {
  DCS: 'Family name',
  DAC: 'First name',
  DAD: 'Middle names',
  DCT: 'Given names',
  DCU: 'Suffix',
  DAQ: 'Document number',
  DBA: 'Expiry date',
  DBB: 'Birth date',
  DBD: 'Issue date',
  DBC: 'Sex',
  DAU: 'Height',
  DAW: 'Weight (lb)',
  DAX: 'Weight (kg)',
  DAY: 'Eye color',
  DAZ: 'Hair color',
  DAG: 'Street',
  DAH: 'Street line 2',
  DAI: 'City',
  DAJ: 'State or province',
  DAK: 'Postal code',
  DCA: 'Vehicle class',
  DCB: 'Restrictions',
  DCD: 'Endorsements',
  DCE: 'Weight range',
  DCF: 'Document discriminator',
  DCG: 'Issuing country',
  DCH: 'Federal commercial vehicle codes',
  DCI: 'Place of birth',
  DCJ: 'Audit information',
  DCK: 'Inventory number',
  DCM: 'Standard vehicle class',
  DCN: 'Standard endorsement',
  DCO: 'Standard restriction',
  DCP: 'Vehicle class description',
  DCQ: 'Endorsement description',
  DCR: 'Restriction description',
  DDA: 'Compliance',
  DDB: 'Card revision date',
  DDD: 'Limited duration',
  DDE: 'Family name truncation',
  DDF: 'First name truncation',
  DDG: 'Middle name truncation',
  DDH: 'Under 18 until',
  DDI: 'Under 19 until',
  DDJ: 'Under 21 until',
  DDL: 'Veteran',
  DDM: 'Commercial licence',
  DDN: 'Non-domiciled',
  DDO: 'Enhanced credential',
  DDP: 'Permit',
};

// The 2025 standard retired these meanings. Leave those codes uninterpreted in 11 and 12.
const formerLabels: Record<string, string> = {
  DDC: 'Hazmat endorsement expiry',
  DBN: 'Alternate family name',
  DBG: 'Alternate given name',
  DBS: 'Alternate suffix',
};

const legacy: Record<string, string> = {
  DAG: 'Mailing street',
  DAH: 'Mailing street line 2',
  DAI: 'Mailing city',
  DAJ: 'Mailing state or province',
  DAK: 'Mailing postal code',
  DAA: 'Name',
  DAB: 'Family name',
  DAE: 'Suffix',
  DAF: 'Prefix',
  DAL: 'Residence street',
  DAM: 'Residence street line 2',
  DAN: 'Residence city',
  DAO: 'Residence state or province',
  DAP: 'Residence postal code',
  DAR: 'Vehicle class',
  DAS: 'Restrictions',
  DAT: 'Endorsements',
  DAV: 'Height (cm)',
  DAU: 'Height (ft/in)',
  DBE: 'Issue timestamp',
  DBF: 'Number of duplicates',
  DBI: 'Non-resident',
  DBJ: 'Customer identifier',
  DBL: 'Alternate birth date',
  DBN: 'Alternate name',
  DBO: 'Alternate family name',
  DBP: 'Alternate first name',
  DBQ: 'Alternate middle name',
  DBR: 'Alternate suffix',
  DBS: 'Alternate prefix',
  PAA: 'Permit class',
  PAB: 'Permit expiry date',
  PAC: 'Permit identifier',
  PAD: 'Permit issue date',
  PAE: 'Permit restrictions',
  PAF: 'Permit endorsements',
};

interface Licence {
  version: number;
  layout: string;
  kind: 'DL' | 'ID';
  issuer: NonNullable<ReturnType<typeof issuerFor>>;
  fields: Map<string, string>;
}

// Annex D.12.3 used "unavail" in 2003 and 2005. Preserve the printed marker for review.
function unavailable(version: number, value = '') {
  return /^UNAVL$/i.test(value) || ((version === 2 || version === 3) && /^UNAVAIL$/i.test(value));
}

function available(version: number, value?: string) {
  return value && !/^NONE$/i.test(value) && !unavailable(version, value) ? value : undefined;
}

function readDates({ version, issuer, fields, layout }: Licence) {
  if (layout === '6360001002' && fields.get('DDC') === '00000000') fields.set('DDC', 'UNAVL');
  const yearFirst = version === 1 || (version >= 3 && issuer.country === 'CAN');
  const codes =
    version === 1
      ? ['DBB', 'DBA', 'DBD', 'DBL', 'PAB', 'PAD']
      : ['DBB', 'DBA', 'DBD', 'DDB', 'DDH', 'DDI', 'DDJ', ...(version <= 10 ? ['DDC'] : [])];
  for (const code of codes) {
    const value = available(version, fields.get(code));
    if (!value) continue;
    if (!/^\d{8}$/.test(value)) return false;
    const date = yearFirst
      ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`
      : `${value.slice(4)}-${value.slice(0, 2)}-${value.slice(2, 4)}`;
    if (!BirthDateSchema.safeParse(date).success) return false;
    fields.set(code, date);
  }
  const birth = available(version, fields.get('DBB'));
  const issue = available(version, fields.get('DBD'));
  const expiry = available(version, fields.get('DBA'));
  // Annex D.12 permits explicit NONE and unavl. Compare every pair of known dates.
  return (
    (!birth || !issue || birth <= issue) &&
    (!issue || !expiry || issue <= expiry) &&
    (!birth || !expiry || birth <= expiry)
  );
}

function nameParts({ version, fields }: Licence) {
  const get = (code: string) => available(version, fields.get(code));
  const familyCode = version === 1 ? 'DAB' : 'DCS';
  let familyName = get(familyCode);
  let givenNames = get(version === 2 || version === 3 ? 'DCT' : 'DAC');
  let middleName = get('DAD');
  let suffix = get(version === 1 ? 'DAE' : 'DCU');
  const prefix = version === 1 ? get('DAF') : undefined;
  const combined = get('DAA');
  if (version === 1 && combined) {
    const parts = combined.split(',').map((part) => available(version, part.trim()));
    if (parts.length > 4 || !parts[0]) return null;
    if (
      [familyName, givenNames, middleName, suffix].some((part, index) => {
        const composite = parts[index];
        if (!part || !composite || part === composite) return false;
        // DL/ID-2000 DAA can give only the middle initial. DAD can spell it out.
        return !(index === 2 && /^\p{L}$/u.test(composite) && part.startsWith(composite));
      })
    )
      return null;
    familyName ??= parts[0];
    givenNames ??= parts[1];
    middleName ??= parts[2];
    suffix ??= parts[3];
  }
  if (!familyName && !fields.has(familyCode)) return null;
  const fullName = [prefix, givenNames, middleName?.replace(/\s*,\s*/g, ' '), familyName, suffix]
    .filter(Boolean)
    .join(' ');
  return {
    ...(familyName && { familyName }),
    ...(givenNames && { givenNames }),
    ...(middleName && { middleName }),
    ...(suffix && { suffix }),
    ...(givenNames && familyName && { fullName }),
  };
}

function readAddress({ fields, version }: Licence, residence: boolean) {
  const codes = residence
    ? ['DAL', 'DAM', 'DAN', 'DAO', 'DAP']
    : ['DAG', 'DAH', 'DAI', 'DAJ', 'DAK'];
  const [line1, line2, city, code, postal] = codes.map((key) =>
    available(version, fields.get(key)),
  );
  const region = code && addressRegion(code);
  if (!line1 || !city || !region || !postal) return undefined;
  // Versions 02 and 03 have an eleven-position DAK. Keep the original for local review.
  const paddedZip =
    (version === 2 || version === 3) && !residence ? /^\d{5}(?:0000|000000)$/ : /^\d{5}0000$/;
  const postalCode =
    region.country === 'US' && paddedZip.test(postal) ? postal.slice(0, 5) : postal;
  const parsed = PostalAddressSchema.safeParse({
    line1,
    city,
    ...region,
    ...(line2 && { line2 }),
    postalCode,
  });
  return parsed.success ? parsed.data : undefined;
}

// A barcode may contain unprinted race, health and legal-status information.
// Only present extension values with a known meaning for the exact issuer layout.
const localLabels: Record<string, Record<string, string>> = {
  '6360321000': { ZMA: 'Inventory control overflow' },
  '6360100900': { ZFA: 'Replacement date', ZFC: 'Safe driver' },
  '6360540900': { ZNB: 'Reformatted name', ZNC: 'Height (ft/in)' },
  '6360541101': {
    ZNA: 'Commercial restrictions',
    ZNB: 'Reformatted name',
    ZNC: 'Height (ft/in)',
  },
};
const privateCodes = new Set(['SIG', 'SCV', 'DBK', 'DBM', 'DCL', 'DDK', 'DBH']);

function displayFields({ fields, issuer, version, layout }: Licence): DocumentRead['fields'] {
  const rows = [
    { code: 'issuer', label: 'Issuing jurisdiction', value: issuer.region },
    { code: 'version', label: 'AAMVA version', value: String(version).padStart(2, '0') },
  ];
  for (const [code, value] of fields) {
    if (!value || privateCodes.has(code) || (version === 1 && code === 'DBG')) continue;
    const local = localLabels[layout]?.[code];
    if (code.startsWith('Z') && !local) continue;
    const label =
      local ??
      (version === 1 || (version === 2 && code === 'DBN') ? legacy[code] : undefined) ??
      (version <= 10 ? formerLabels[code] : undefined) ??
      labels[code] ??
      code;
    rows.push({ code, label, value });
  }
  return rows;
}

export function readLicence(input: Licence): DocumentRead | null {
  const { version, issuer, kind, fields } = input;
  const country = available(version, fields.get('DCG'));
  // DAJ is the holder's address, which can differ from the authority identified by the IIN.
  const region = available(version, fields.get('DAJ'));
  if (version !== 1 && !fields.has('DCG')) return null;
  if (
    country &&
    country !== issuer.country &&
    !(version <= 2 && country === 'CDN' && issuer.country === 'CAN')
  )
    return null;
  if (!fields.has('DAJ') || (region && !/^[A-Z]{2}$/.test(region))) return null;
  if (!['DAQ', 'DBA', 'DBB', 'DBD'].every((code) => fields.has(code)) || !readDates(input))
    return null;
  const name = nameParts(input);
  if (!name) return null;
  const flags = ['DDE', 'DDF', 'DDG'].map((code) => fields.get(code));
  if (flags.some((flag) => flag && !/^[NTU]$/.test(flag))) return null;
  const incompleteName =
    !name.familyName ||
    !name.givenNames ||
    (version >= 4 && flags.some((flag) => flag !== 'N')) ||
    // DL/ID-2000 permits initials in both DAA and DAD. Keep them in the local preview.
    (version === 1 && /^\p{L}\.?$/u.test(name.middleName ?? '')) ||
    unavailable(version, fields.get('DAD'));
  // The 2000 directory defines separate residence (DAL–DAP) and mailing (DAG–DAK) groups.
  const address = readAddress(input, version === 1);
  const mailingAddress = version === 1 ? readAddress(input, false) : undefined;
  const birthDate = available(version, fields.get('DBB'));
  const expiryDate = available(version, fields.get('DBA'));
  const result = DocumentReadSchema.safeParse({
    kind: kind === 'DL' ? 'licence' : 'id',
    issuingCountry: issuer.country,
    ...(birthDate && { birthDate }),
    ...name,
    ...(expiryDate && { expiryDate }),
    ...(address && { address }),
    ...(address && version === 1 && { residenceOnly: true }),
    ...(mailingAddress && { mailingAddress }),
    ...(incompleteName && { truncated: true }),
    fields: displayFields(input),
  });
  return result.success ? result.data : null;
}
