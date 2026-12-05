import { isPrivateName } from '../../../../passkit/template/scan-display/privacy.ts';
import {
  type InputSchema,
  isFormatSecret,
} from '../../../../passkit/template/scan-display/scope.ts';

type Schema = Record<string, unknown>;
const asSchema = (v: unknown): Schema =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Schema) : {};

/** The scanner's private-name policy: contacts, addresses and credentials, by name, widget or format. */
const withheld = (name: string, schema: Schema): boolean =>
  isFormatSecret(schema as InputSchema) ||
  isPrivateName(name) ||
  (typeof schema['x-widget'] === 'string' && isPrivateName(schema['x-widget']));

/** Drops withheld inputs at any depth, list items included; the rest is kept as is. */
function without(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) return value.map((item) => without(item, asSchema(schema.items)));
  if (!value || typeof value !== 'object') return value;
  const props = asSchema(schema.properties);
  return Object.fromEntries(
    Object.entries(value as Schema)
      .filter(([name]) => !withheld(name, asSchema(props[name])))
      .map(([name, v]) => [name, without(v, asSchema(props[name]))]),
  );
}

/** A pass's input as the model may read it: no contact, address or credential field at any depth. */
export const withoutPrivateInput = (
  input: Record<string, unknown>,
  schema: unknown,
): Record<string, unknown> => without(input, asSchema(schema)) as Record<string, unknown>;
