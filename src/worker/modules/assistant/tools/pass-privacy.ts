import type { TemplateManifest } from '../../../../passkit/template/manifest.ts';
import { isPrivateName } from '../../../../passkit/template/scan-display/privacy.ts';
import {
  barcodeOnlyInputs,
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

/** Keywords this walk does not follow: a field under one is withheld whole, since its format is unknown. */
const OPAQUE = ['$ref', 'oneOf', 'anyOf', 'allOf', 'if', 'then', 'else', 'patternProperties'];
const opaque = (schema: Schema): boolean =>
  OPAQUE.some((k) => k in schema) ||
  (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null);

/** Drops withheld inputs at any depth, list items included; the rest is kept as is. */
function without(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) return value.map((item) => without(item, asSchema(schema.items)));
  if (!value || typeof value !== 'object') return value;
  const props = asSchema(schema.properties);
  return Object.fromEntries(
    Object.entries(value as Schema)
      .filter(([name]) => !withheld(name, asSchema(props[name])) && !opaque(asSchema(props[name])))
      .map(([name, v]) => [name, without(v, asSchema(props[name]))]),
  );
}

/**
 * A pass's input as the model may read it: no contact, address or credential field at any depth, and no
 * top-level input bound only to the barcode message. A schema this walk cannot follow withholds its field.
 */
export const withoutPrivateInput = (
  input: Record<string, unknown>,
  manifest: Pick<TemplateManifest, 'inputs' | 'bindings'>,
): Record<string, unknown> => {
  const schema = asSchema(manifest.inputs);
  if (opaque(schema)) return {};
  const secrets = barcodeOnlyInputs(manifest);
  const kept = without(input, schema) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(kept).filter(([name]) => !secrets.has(name)));
};
