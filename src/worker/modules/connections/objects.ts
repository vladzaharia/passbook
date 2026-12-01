import type { ConnectorObject } from '../../../shared/contracts/index.ts';
import type { AnyConnector } from '../../connectors/types.ts';
import { ValidationError } from '../../platform/errors.ts';

/** What a connector can sync, as the catalog lists it. */
export function objectItems(def: AnyConnector): ConnectorObject[] {
  return Object.entries(def.objects ?? {}).map(([key, o]) => ({
    key,
    label: o.label,
    required: o.required === true,
    scope: o.scope ?? null,
  }));
}

/** The object this connection's records belong to. */
export function recordObject(def: AnyConnector, config: unknown): string | null {
  if (def.objectOf) return def.objectOf(config);
  const keys = Object.keys(def.objects ?? {});
  return keys.length === 1 ? (keys[0] ?? null) : null;
}

/** What a connection syncs when the caller names nothing: the required objects and the connection's own. */
export function defaultObjects(def: AnyConnector | undefined, config: unknown): string[] {
  if (!def) return [];
  const own = recordObject(def, config);
  return Object.entries(def.objects ?? {})
    .filter(([key, o]) => o.required === true || key === own)
    .map(([key]) => key);
}

/** The keys to store: the required objects always, then the requested ones; unknown keys are refused. */
export function resolveObjects(
  def: AnyConnector,
  config: unknown,
  requested: readonly string[] | undefined,
): string[] {
  if (requested === undefined) return defaultObjects(def, config);
  const known = def.objects ?? {};
  const bad = requested.findIndex((k) => !Object.hasOwn(known, k));
  if (bad >= 0) {
    throw new ValidationError('Unknown object.', [
      { path: `objects.${bad}`, message: 'Not an object of this connector.' },
    ]);
  }
  const wanted = new Set(requested);
  return Object.entries(known)
    .filter(([key, o]) => o.required === true || wanted.has(key))
    .map(([key]) => key);
}

/** False when the connection has a stored selection that leaves out the object its records belong to. */
export function objectSelected(
  def: AnyConnector,
  config: unknown,
  selected: readonly string[] | null,
): boolean {
  if (selected === null) return true;
  const own = recordObject(def, config);
  return own === null || selected.includes(own);
}
