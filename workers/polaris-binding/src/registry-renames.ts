import { ALIASES_KEY, parseAliases } from './aliases.ts';
import { type BindingEnv, type Role, WRITABLE_ROLES } from './types.ts';

/** The `GROUPS` key for the deployed renames: `{"<old name>": "<new name>"}`. Nothing else names a rename. */
export const RENAMES_KEY = 'renames';

/** One legacy group to rename in place: `from` is a configured name or alias, `to` a configured name of `role`. */
export interface Rename {
  role: Role;
  from: string;
  to: string;
}

const ROLE_KEYS: readonly string[] = [...WRITABLE_ROLES, 'platform_admin', 'users'];

/**
 * The renames in `GROUPS`, validated against the same JSON: `from` is a configured name or alias, `to` a
 * configured name of the same role that starts with `prefix`, one rename per role. An alias is only valid for `console`. `null` when the map is
 * malformed; no map is an empty list.
 */
export function parseRenames(env: Pick<BindingEnv, 'GROUPS' | 'GROUP_PREFIX'>): Rename[] | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(String(env.GROUPS)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const map = raw?.[RENAMES_KEY];
  if (map === undefined) return [];
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const aliases = parseAliases(raw[ALIASES_KEY] ?? []) ?? [];
  const names = new Map<string, Role>();
  for (const [role, value] of Object.entries(raw)) {
    if (role === ALIASES_KEY || role === RENAMES_KEY) continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      const n = (v as { name?: unknown } | null)?.name;
      if (typeof n === 'string' && ROLE_KEYS.includes(role)) names.set(n, role as Role);
    }
  }
  const prefix = String(env.GROUP_PREFIX ?? '');
  const out: Rename[] = [];
  for (const [from, to] of Object.entries(map)) {
    if (typeof to !== 'string' || !prefix || !to.startsWith(prefix) || from === to) return null;
    const role = names.get(to);
    if (!role) return null;
    const fromRole = names.get(from);
    // An alias names no role, so it may only feed the writable console role; a protected role needs a same-role name.
    if (fromRole ? fromRole !== role : !(aliases.includes(from) && role === 'console')) return null;
    out.push({ role, from, to });
  }
  const roles = out.map((r) => r.role);
  const tos = out.map((r) => r.to);
  if (new Set(roles).size !== roles.length || new Set(tos).size !== tos.length) return null;
  return out;
}
