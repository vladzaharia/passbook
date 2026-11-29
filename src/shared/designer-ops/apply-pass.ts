import type { PassStyle } from '@/passkit/types.ts';
import {
  type DesignDoc,
  type Dict,
  dictOf,
  groupsFor,
  isRecord,
  legacyStyleOf,
  styleOf,
  type Target,
} from '@/shared/designer-ops/doc.ts';

/** Copies the two documents; assets are replaced, never edited, so they are shared. */
export function copy(doc: DesignDoc): DesignDoc {
  return {
    passJson: structuredClone(doc.passJson),
    manifest: structuredClone(doc.manifest),
    assets: doc.assets,
    target: doc.target,
  };
}

const POSTER: Partial<Record<PassStyle, string[]>> = {
  eventTicket: ['posterEventTicket', 'eventTicket'],
  boardingPass: ['semanticBoardingPass', 'boardingPass'],
};

export const hasPoster = (pass: Dict): boolean =>
  isRecord(pass.posterGeneric) ||
  (Array.isArray(pass.preferredStyleSchemes) &&
    pass.preferredStyleSchemes.some(
      (s) => s === 'posterEventTicket' || s === 'semanticBoardingPass',
    ));

const POSTER_LIMIT = { headerFields: 1, primaryFields: 4 } as const;

/** Generic's fields laid out in the poster groups; what does not fit goes to additional info. */
function posterFrom(generic: Dict): Dict {
  const list = (g: string): Dict[] => (Array.isArray(generic[g]) ? (generic[g] as Dict[]) : []);
  const header = list('headerFields');
  const primary = list('primaryFields');
  const dict: Dict = {
    headerFields: header.slice(0, POSTER_LIMIT.headerFields),
    primaryFields: primary.slice(0, POSTER_LIMIT.primaryFields),
    additionalInfoFields: [
      ...header.slice(POSTER_LIMIT.headerFields),
      ...primary.slice(POSTER_LIMIT.primaryFields),
      ...list('secondaryFields'),
      ...list('auxiliaryFields'),
    ],
    footerFields: [],
    backFields: list('backFields'),
  };
  return structuredClone(dict);
}

/** The reverse, for a draft that has only the poster layout. */
function genericFrom(poster: Dict): Dict {
  const list = (g: string): Dict[] => (Array.isArray(poster[g]) ? (poster[g] as Dict[]) : []);
  return structuredClone({
    headerFields: list('headerFields'),
    primaryFields: list('primaryFields').slice(0, 1),
    secondaryFields: [...list('primaryFields').slice(1), ...list('additionalInfoFields')],
    auxiliaryFields: list('footerFields'),
    backFields: list('backFields'),
  });
}

export function setPoster(doc: DesignDoc, on: boolean): DesignDoc {
  const next = copy(doc);
  const style = legacyStyleOf(next.passJson);
  if (style === 'generic') {
    if (on) {
      if (isRecord(next.passJson.posterGeneric)) return doc;
      const generic = isRecord(next.passJson.generic) ? next.passJson.generic : {};
      next.passJson.posterGeneric = posterFrom(generic);
    } else {
      if (!isRecord(next.passJson.posterGeneric)) return doc;
      delete next.passJson.posterGeneric;
      next.target = undefined;
    }
    return next;
  }
  const schemes = POSTER[style];
  if (!schemes) return doc;
  if (on) next.passJson.preferredStyleSchemes = schemes;
  else delete next.passJson.preferredStyleSchemes;
  return next;
}

/** Repairs a draft that has posterGeneric alone: Generic is made from the poster fields. */
export function addGenericLayout(doc: DesignDoc): DesignDoc {
  const poster = doc.passJson.posterGeneric;
  if (
    !isRecord(poster) ||
    legacyStyleOf(doc.passJson) !== 'generic' ||
    isRecord(doc.passJson.generic)
  )
    return doc;
  const next = copy(doc);
  next.passJson.generic = genericFrom(poster);
  return next;
}

export function setTarget(doc: DesignDoc, target: Target): DesignDoc {
  if (doc.target === target) return doc;
  return { ...doc, target };
}

/** Switching style keeps the dictionary and moves fields the new style does not draw to the back. */
export function setStyle(doc: DesignDoc, style: PassStyle): DesignDoc {
  const from = legacyStyleOf(doc.passJson);
  if (from === style || style === 'posterGeneric') return doc;
  const next = copy(doc);
  const old = dictOf(next.passJson, 'legacy');
  delete next.passJson[from];
  delete next.passJson.posterGeneric;
  next.target = undefined;
  const allowed = new Set<string>(groupsFor(style));
  const dict: Dict = {};
  const back = [...(Array.isArray(old.backFields) ? old.backFields : [])];
  for (const [k, v] of Object.entries(old)) {
    if (k === 'transitType') continue;
    if (allowed.has(k)) dict[k] = v;
    else if (Array.isArray(v)) back.push(...v);
  }
  if (back.length) dict.backFields = back;
  if (style === 'boardingPass') dict.transitType = old.transitType ?? 'PKTransitTypeGeneric';
  next.passJson[style] = dict;
  delete next.passJson.preferredStyleSchemes;
  return next;
}

export function setPassProp(doc: DesignDoc, key: string, value: unknown): DesignDoc {
  const next = copy(doc);
  if (value === undefined || value === '') delete next.passJson[key];
  else next.passJson[key] = value;
  return next;
}

export function setDictProp(doc: DesignDoc, key: string, value: unknown): DesignDoc {
  const next = copy(doc);
  const dict = dictOf(next.passJson, next.target);
  if (value === undefined || value === '') delete dict[key];
  else dict[key] = value;
  next.passJson[styleOf(next.passJson, next.target)] = dict;
  return next;
}
