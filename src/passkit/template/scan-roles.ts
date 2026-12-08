import type { TemplateManifest } from '../types.ts';
import { isRecord, propertiesOf, type Report, typeOf } from './scan-actions.ts';

const ROLES = new Set(['guestCode', 'hostEmail']);

/** A reader of the input: its binding value, or a display string, names it as the start of a path (`{{pass.code}}` is not `code`). */
function readerOf(input: string): (v: unknown) => boolean {
  const reads = new RegExp(`\\{\\{[^}]*(?<![\\w.])${input.replace(/[^\w]/g, '\\$&')}\\b`);
  return (v) => v !== undefined && reads.test(JSON.stringify(v));
}

/**
 * Whether the input reaches anything but a wallet field showing it whole: the barcode, the heading, a
 * pointer or action, or a field whose value is more than `{{input}}`. The code is derived at emit, so
 * only that one shape can be opened and redacted exactly.
 */
function misplaced(manifest: TemplateManifest, input: string): boolean {
  const read = readerOf(input);
  const whole = new RegExp(`^\\{\\{\\s*${input.replace(/[^\w]/g, '\\$&')}\\s*\\}\\}$`);
  const places = [manifest.display.title, manifest.display.subtitle, manifest.display.status];
  return (
    places.some(read) ||
    manifest.bindings.some(
      (b) =>
        read(b.value) && !('field' in b.to && typeof b.value === 'string' && whole.test(b.value)),
    )
  );
}

/**
 * `scan.roles` names the input that plays a kiosk role: `guestCode` holds the code a guest types
 * (written at issue, never supplied) and `hostEmail` the person a guest has come to see.
 */
export function rolesIssues(manifest: TemplateManifest, roles: unknown, error: Report): void {
  if (!isRecord(roles)) {
    error('SCAN_ROLES', 'roles must be an object.', 'scan.roles');
    return;
  }
  const properties = propertiesOf(manifest);
  const required = (manifest.inputs as { required?: unknown } | undefined)?.required;
  for (const [role, name] of Object.entries(roles)) {
    const path = `scan.roles.${role}`;
    if (!ROLES.has(role)) {
      error('SCAN_ROLES', `${role} is not a field role.`, path);
      continue;
    }
    const known = typeof name === 'string' && Object.hasOwn(properties, name);
    if (!known || typeOf(properties[name]) !== 'string') {
      error('SCAN_ROLES', `${role} must name a text input.`, path);
      continue;
    }
    if (role !== 'guestCode') continue;
    // The name is read by SQL over every template version, so it keeps to the usual field-name characters.
    if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(name))
      error(
        'SCAN_ROLES',
        'The guest code input name can only use letters, digits, underscores, dots and hyphens.',
        path,
      );
    if (Array.isArray(required) && required.includes(name))
      error(
        'SCAN_ROLES',
        'The guest code input is written at issue, so it cannot be required.',
        path,
      );
    if (manifest.scan?.lookup?.input === name)
      error('SCAN_ROLES', 'The guest code input cannot be the lookup input.', path);
    if (misplaced(manifest, name))
      error(
        'SCAN_ROLES',
        'The guest code input can only fill a wallet field, whole, not the barcode, heading or text around it.',
        path,
      );
    const guest = manifest.scan?.access?.plans.some((p) => p.kind === 'guest');
    if (!guest) error('SCAN_ROLES', 'A guest code needs an access plan of kind guest.', path);
  }
}
