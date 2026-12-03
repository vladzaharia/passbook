import { SCAN_ICONS } from '../../../../passkit/template/scan-display/icons.ts';
import { BLUEPRINT_GROUPS } from '../../../../passkit/types.ts';

const ICONS: ReadonlySet<string> = new Set(SCAN_ICONS);
const GROUPS: ReadonlySet<string> = new Set(BLUEPRINT_GROUPS);

/** Only built-in packages may be blueprints; `display.icon` names a curated icon. */
export function checkIdentity(
  m: Record<string, unknown>,
  uploaded: boolean,
  error: (code: string, message: string, path?: string) => void,
): void {
  if (uploaded && m.blueprint !== undefined)
    error('MANIFEST_BLUEPRINT', 'Only built-in templates can be blueprints.', 'blueprint');
  else if (m.blueprint !== undefined && typeof m.blueprint !== 'boolean')
    error('MANIFEST_BLUEPRINT', 'blueprint must be true or false.', 'blueprint');
  const display = m.display as Record<string, unknown> | undefined;
  const { group, aliases } = display ?? {};
  if (group !== undefined && (typeof group !== 'string' || !GROUPS.has(group)))
    error('MANIFEST_GROUP', 'display.group must be one of the gallery groups.', 'display.group');
  if (
    aliases !== undefined &&
    (!Array.isArray(aliases) ||
      aliases.length > 12 ||
      aliases.some((a) => typeof a !== 'string' || a.length === 0 || a.length > 32))
  )
    error(
      'MANIFEST_ALIASES',
      'display.aliases must be up to 12 words of 32 characters.',
      'display.aliases',
    );
  if (uploaded && (display?.family !== undefined || display?.variant !== undefined))
    error(
      'MANIFEST_FAMILY',
      'Only built-in templates can set display.family and display.variant.',
      'display.family',
    );
  else checkFamily(display, error);
  const icon = display?.icon;
  if (icon !== undefined && (typeof icon !== 'string' || !ICONS.has(icon)))
    error('MANIFEST_ICON', 'display.icon must be one of the curated icons.', 'display.icon');
}

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** `display.family` is `{ id, label }`, `display.variant` a short label, and a variant needs a family. */
function checkFamily(
  display: Record<string, unknown> | undefined,
  error: (code: string, message: string, path?: string) => void,
): void {
  const { family, variant } = display ?? {};
  if (family !== undefined) {
    const f = family as { id?: unknown; label?: unknown } | null;
    const ok =
      typeof f === 'object' &&
      f !== null &&
      typeof f.id === 'string' &&
      f.id.length <= 32 &&
      KEBAB.test(f.id) &&
      typeof f.label === 'string' &&
      f.label.length > 0 &&
      f.label.length <= 24;
    if (!ok)
      error(
        'MANIFEST_FAMILY',
        'display.family must be an id in kebab-case and a label of up to 24 characters.',
        'display.family',
      );
  }
  if (variant !== undefined) {
    if (typeof variant !== 'string' || variant.length === 0 || variant.length > 16)
      error(
        'MANIFEST_VARIANT',
        'display.variant must be a label of up to 16 characters.',
        'display.variant',
      );
    else if (family === undefined)
      error('MANIFEST_VARIANT', 'display.variant needs display.family.', 'display.variant');
  }
}

/** A template made from a blueprint is not a blueprint's family member: drop `display.family` and `display.variant`. */
export function withoutFamily<T extends object>(manifest: T): T {
  const display = (manifest as { display?: Record<string, unknown> }).display;
  if (!display) return manifest;
  const { family: _family, variant: _variant, ...rest } = display;
  return { ...manifest, display: rest };
}
