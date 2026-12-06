import type { Target, TemplateManifest } from '../types.ts';
import { isRecord, propertiesOf, type Report, typeOf } from './scan-actions.ts';

const ROLES = new Set(['guestCode', 'hostEmail']);

/** Whether a barcode binding reads the input. A pass field may show a guest code: it is derived at emit. */
function inBarcode(manifest: TemplateManifest, input: string): boolean {
  // The name must start a path: `{{pass.code}}` is not the input `code`.
  const reads = new RegExp(`\\{\\{[^}]*(?<![\\w.])${input.replace(/[^\w]/g, '\\$&')}\\b`);
  const read = (v: unknown) => v !== undefined && reads.test(JSON.stringify(v));
  const barcode = (to: Target) => 'barcode' in to;
  return manifest.bindings.some((b) => barcode(b.to) && read(b.value));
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
    if (Array.isArray(required) && required.includes(name))
      error(
        'SCAN_ROLES',
        'The guest code input is written at issue, so it cannot be required.',
        path,
      );
    if (manifest.scan?.lookup?.input === name)
      error('SCAN_ROLES', 'The guest code input cannot be the lookup input.', path);
    if (inBarcode(manifest, name))
      error('SCAN_ROLES', 'The guest code input cannot feed the barcode.', path);
    const guest = manifest.scan?.access?.plans.some((p) => p.kind === 'guest');
    if (!guest) error('SCAN_ROLES', 'A guest code needs an access plan of kind guest.', path);
  }
}
