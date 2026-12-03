import { parseParts, splitPath } from '../../template/scan-display/text.ts';
import { blockTexts } from './kinds.ts';
import type { Block } from './schema.ts';

/**
 * Where block text gets its values (03 3.4): each `{{root.key}}` path a block may read names the
 * content role that supplies it, so a block bound to a role resolves on any template that maps that
 * role. A path with no role here draws empty on every pass, so the save check refuses it.
 */

/**
 * Roles with no existing root (`kicker`, `noun`, `directions`, `info.*`, `days`) are not here: they
 * need a `print` root in the scan display's `SCOPE_ROOTS` (n8-ds), and are refused until it exists.
 */
/** Print path -> content role (`print/roles.ts`). The one table `printScope` and the content binder share. */
export const PATH_ROLES: Readonly<Record<string, string>> = Object.assign(Object.create(null), {
  'holder.name': 'holder',
  'event.title': 'title',
  'event.venue': 'venue',
  'event.address': 'address',
  'event.room': 'room',
  'event.start': 'start',
  'event.end': 'end',
  'event.doors': 'doors',
  'pass.type': 'type',
  'pass.seat': 'seat',
  'pass.validFrom': 'validFrom',
  'pass.validUntil': 'validUntil',
});

/** The role a path reads; undefined for a path no role supplies. */
export const roleOfPath = (root: string, rest: readonly string[]): string | undefined =>
  rest.length === 1 ? PATH_ROLES[`${root}.${rest[0]}`] : undefined;

/** Every role the lists' texts read through a `{{root.key}}` path: the content binder binds these. */
export function textRolesIn(lists: Iterable<readonly Block[] | undefined>): string[] {
  const roles = new Set<string>();
  for (const list of lists)
    for (const b of list ?? [])
      for (const { text } of blockTexts(b))
        for (const part of parseParts(text).parts ?? []) {
          const split = part.path === undefined ? null : splitPath(part.path);
          const role = split && roleOfPath(split.root, split.rest);
          if (role) roles.add(role);
        }
  return [...roles];
}
