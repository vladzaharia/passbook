import { isRecord } from '@/shared/designer-ops/doc.ts';
import type { Manifest } from './scan-fields.tsx';

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const spaced = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .toLowerCase();

function inputSchema(manifest: Manifest | undefined, path: string): Record<string, unknown> | null {
  const name = /^(?:inputs\.)?([\w-]+)$/.exec(path)?.[1];
  const inputs = manifest && isRecord(manifest.inputs) ? manifest.inputs : null;
  const props = inputs && isRecord(inputs.properties) ? inputs.properties : null;
  const schema = name && props ? props[name] : null;
  return isRecord(schema) ? schema : null;
}

/** What a person calls a field: the input's title, else its name without the `inputs` root. */
export function fieldName(path: string, manifest?: Manifest): string {
  const title = inputSchema(manifest, path)?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  return cap(spaced(path.replace(/^(inputs|fields)\./, '')));
}

export function isNumberField(path: string, manifest?: Manifest): boolean {
  const type = inputSchema(manifest, path)?.type;
  return type === 'number' || type === 'integer';
}
