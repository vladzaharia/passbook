// The plan features a template version uses (billing E3). A pass create checks the ones its built pass.json
// carries; promote to Live checks the ones the version carries. Both are waived in Test and re-checked in Live.
import { PASS_STYLES, type PassStyle } from '../../../passkit/types.ts';

export interface VersionFeature {
  key: 'passes.locations' | 'passes.beacons' | 'templates.stylesBlocked';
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

/** A version's features: its pass.json's, plus those its behaviors add when a pass is built. */
export function versionFeatures(version: {
  manifest: unknown;
  passJson: unknown;
}): VersionFeature[] {
  const out = passJsonFeatures(version.passJson);
  const used =
    isObject(version.manifest) && Array.isArray(version.manifest.behaviors)
      ? version.manifest.behaviors.map((b) => (isObject(b) ? b.use : undefined))
      : [];
  const add = (key: VersionFeature['key'], behavior: string) => {
    if (used.includes(behavior) && !out.some((f) => f.key === key)) out.push({ key });
  };
  add('passes.locations', 'venue-locations');
  add('passes.beacons', 'beacons');
  return out;
}
