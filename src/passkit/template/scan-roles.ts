import type { TemplateManifest } from '../types.ts';
import { isRecord, propertiesOf, type Report, typeOf } from './scan-actions.ts';

const ROLES = new Set(['guestCode', 'hostEmail']);

/** Whether an expression of the pass, its barcode or its heading reads the input. */
function shown(manifest: TemplateManifest, input: string): boolean {
  const reads = new RegExp(`\\{\\{[^}]*\\b${input.replace(/[^\w]/g, '\\$&')}\\b`);
  const places = [manifest.display.title, manifest.display.subtitle, manifest.display.status];
  return [...manifest.bindings.map((b) => b.value), ...places].some(
    (v) => v !== undefined && reads.test(JSON.stringify(v)),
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
    if (Array.isArray(required) && required.includes(name))
      error(
        'SCAN_ROLES',
        'The guest code input is written at issue, so it cannot be required.',
        path,
      );
    if (manifest.scan?.lookup?.input === name)
      error('SCAN_ROLES', 'The guest code input cannot be the lookup input.', path);
    if (shown(manifest, name))
      error('SCAN_ROLES', 'The guest code input cannot feed the barcode or a visible field.', path);
    const guest = manifest.scan?.access?.plans.some((p) => p.kind === 'guest');
    if (!guest) error('SCAN_ROLES', 'A guest code needs an access plan of kind guest.', path);
  }
}
