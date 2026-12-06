/** Key names that must never appear in the OpenAPI document, snapshots or reference examples. */
export const CANARY_NAMES =
  /"(scanCode|scan_code|practiceCode|keyHex|handleRef|rollingSeed|rollingKey|totpDetails|seed)"\s*:/;

/**
 * The one exemption: the Test practice codes route answers `practiceCode`, and only that
 * field, for passes the server marked as practice passes (SK23). No other route, no other
 * field and no schema-level allowance.
 */
export const PRACTICE_CODES_ROUTE = { path: '/api/v1/scan/practice-kit/codes', method: 'get' };
export const PRACTICE_CODES_FIELD = 'practiceCode';

type Json = Record<string, unknown>;

const refName = (r: string): string => r.split('/').pop() as string;

/** Names of the component schemas reachable from a node. */
function reach(node: unknown, schemas: Record<string, Json>, seen: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Json;
  if (typeof n.$ref === 'string') {
    const name = refName(n.$ref);
    if (seen.has(name)) return;
    seen.add(name);
    reach(schemas[name], schemas, seen);
    return;
  }
  for (const v of Object.values(n)) reach(v, schemas, seen);
}

/** Removes the field from every inline `properties` object under a node; `$ref`s are not followed. */
function strip(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Json;
  const props = n.properties as Json | undefined;
  if (props && typeof props === 'object') delete props[PRACTICE_CODES_FIELD];
  for (const v of Object.values(n)) strip(v);
}

/**
 * The document as text with `practiceCode` removed from the response of the exempt route,
 * and only there. A component schema the route shares with another operation is left
 * alone, so the field then still fails the name check.
 */
export function withoutPracticeExemption(document: unknown): string {
  const doc = JSON.parse(JSON.stringify(document)) as Json;
  const paths = (doc.paths ?? {}) as Record<string, Json>;
  const schemas = ((doc.components as Json | undefined)?.schemas ?? {}) as Record<string, Json>;
  const route = paths[PRACTICE_CODES_ROUTE.path]?.[PRACTICE_CODES_ROUTE.method] as Json | undefined;
  if (!route) return JSON.stringify(doc);
  const own = new Set<string>();
  reach(route, schemas, own);
  const others = new Set<string>();
  for (const [p, item] of Object.entries(paths))
    for (const [m, op] of Object.entries(item))
      if (!(p === PRACTICE_CODES_ROUTE.path && m === PRACTICE_CODES_ROUTE.method))
        reach(op, schemas, others);
  strip(route.responses);
  for (const name of own) if (!others.has(name)) strip(schemas[name]);
  return JSON.stringify(doc);
}
