// AAMVA Issuer Identification Numbers. Each row starts at the listed IIN, in ascending order.
// https://www.aamva.org/identity/issuer-identification-numbers-%28iin%29
const ranges = [
  [604426, 'PE AS QC YT MP PR AB NU NT'],
  [636000, 'VA NY MA MD NC SC CT LA MT NM'],
  [636010, 'FL DE ON NS CA TX NL NB IA GU'],
  [636020, 'CO AR KS OH VT PA AZ -- BC OR'],
  [636030, 'MO WI MI AL ND IL NJ IN MN NH'],
  [636040, 'UT ME SD DC SK WA KY HI MB NV'],
  [636050, 'ID MS RI TN NE GA -- -- OK AK'],
  [636060, 'WY WV VI'],
] as const;

const regions = new Map<number, string>();
for (const [first, codes] of ranges) {
  for (const [offset, region] of codes.split(' ').entries()) {
    if (region !== '--') regions.set(first + offset, region);
  }
}

const canadian = new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));
const supported = new Set(regions.values());

export function addressRegion(code: string) {
  const region = code === 'NF' ? 'NL' : code;
  if (!supported.has(region)) return null;
  return { region, country: canadian.has(region) ? 'CA' : 'US' };
}

export function issuerFor(iin: number) {
  // The diplomatic issuer has no geographic abbreviation or confirmed local extension.
  if (iin === 636027) return { region: 'US Department of State', country: 'USA', extension: null };
  const region = regions.get(iin);
  if (!region) return null;
  // Annex D uses the first letter of the jurisdiction's name, including for extensions.
  const initial = region === 'MP' ? 'N' : region[0];
  return { region, country: canadian.has(region) ? 'CAN' : 'USA', extension: `Z${initial}` };
}
