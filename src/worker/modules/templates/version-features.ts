// The plan features a template version uses (billing E3). A pass create checks the ones its built pass.json
// carries; promote to Live checks the ones the version carries. Both are waived in Test and re-checked in Live.
import { PASS_STYLES, type PassStyle } from '../../../passkit/types.ts';

export interface VersionFeature {
  key:
    | 'passes.locations'
    | 'passes.beacons'
    | 'templates.stylesBlocked'
    | 'nfc.wallet'
    | 'passes.rolling';
  want?: PassStyle;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

/** The features a pass.json uses: location and beacon relevance, and its style. */
export function passJsonFeatures(passJson: unknown): VersionFeature[] {
  if (!isObject(passJson)) return [];
  const out: VersionFeature[] = [];
  if (nonEmpty(passJson.locations)) out.push({ key: 'passes.locations' });
  if (nonEmpty(passJson.beacons)) out.push({ key: 'passes.beacons' });
  for (const style of PASS_STYLES)
    if (isObject(passJson[style])) out.push({ key: 'templates.stylesBlocked', want: style });
  return out;
}

/** Whether a behavior's config can produce a location (a venue table with entries) or a beacon (static or from input). */
const yields = (behavior: string, config: unknown, lookups: unknown): boolean => {
  const c = isObject(config) ? config : {};
  if (behavior === 'beacons')
    return (nonEmpty(c.beacons) || typeof c.input === 'string') && c.max !== 0;
  const venues = typeof c.venues === 'string' && isObject(lookups) ? lookups[c.venues] : undefined;
  return isObject(venues) && Object.keys(venues).length > 0;
};

/** A version's features: its pass.json's, plus those its behaviors add when a pass is built. */
export function versionFeatures(version: {
  manifest: unknown;
  passJson: unknown;
}): VersionFeature[] {
  const out = passJsonFeatures(version.passJson);
  const manifest = isObject(version.manifest) ? version.manifest : {};
  const uses = (Array.isArray(manifest.behaviors) ? manifest.behaviors : []).filter(isObject);
  const add = (key: VersionFeature['key'], behavior: string) => {
    if (out.some((f) => f.key === key)) return;
    if (uses.some((b) => b.use === behavior && yields(behavior, b.config, manifest.lookups)))
      out.push({ key });
  };
  add('passes.locations', 'venue-locations');
  add('passes.beacons', 'beacons');
  const nfc = manifest.nfc;
  if (isObject(nfc) && nfc.enabled === true) out.push({ key: 'nfc.wallet' });
  if (isObject(manifest.scan) && isObject(manifest.scan.rolling))
    out.push({ key: 'passes.rolling' });
  return out;
}
