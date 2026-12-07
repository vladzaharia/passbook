import { isPrivateName } from '../../../../passkit/template/scan-display/privacy.ts';
import {
  type InputSchema,
  isFormatSecret,
  secretInputs,
} from '../../../../passkit/template/scan-display/scope.ts';
import type { Personalization, TemplateManifest } from '../../../../passkit/types.ts';
import { stripGuestInput } from '../../passes/guest-code-seal.ts';

type Schema = Record<string, unknown>;
const asSchema = (v: unknown): Schema =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Schema) : {};

/** The scanner's private-name policy: contacts, addresses and credentials, by name, widget or format. */
const withheld = (name: string, schema: Schema): boolean =>
  isFormatSecret(schema as InputSchema) ||
  isPrivateName(name) ||
  (typeof schema['x-widget'] === 'string' && isPrivateName(schema['x-widget']));

/** Keywords this walk does not follow: a field under one is withheld whole, since its format is unknown. */
const OPAQUE = [
  '$ref',
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'patternProperties',
  'dependentSchemas',
  'dependencies',
  'unevaluatedProperties',
  'unevaluatedItems',
  'prefixItems',
];
const opaque = (schema: Schema): boolean =>
  OPAQUE.some((k) => k in schema) ||
  (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null) ||
  schema.additionalProperties === true ||
  Array.isArray(schema.items);

const isObject = (v: unknown): v is Schema => !!v && typeof v === 'object' && !Array.isArray(v);

/** A list is readable only when its items follow one plain object schema. */
const blindList = (value: unknown, schema: Schema): boolean =>
  Array.isArray(value) && (!isObject(schema.items) || opaque(schema.items));

/** Drops withheld inputs at any depth, list items included, and any key the schema does not declare. */
function without(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) {
    const items = asSchema(schema.items);
    return value.filter((item) => !blindList(item, items)).map((item) => without(item, items));
  }
  if (!value || typeof value !== 'object') return value;
  const props = asSchema(schema.properties);
  return Object.fromEntries(
    Object.entries(value as Schema)
      .filter(([name, v]) => {
        const sub = props[name];
        return isObject(sub) && !withheld(name, sub) && !opaque(sub) && !blindList(v, sub);
      })
      .map(([name, v]) => [name, without(v, asSchema(props[name]))]),
  );
}

/**
 * A pass's input as the model may read it: no contact, address or credential field at any depth, no
 * top-level input the scanner treats as a secret, and nothing the schema does not declare. A schema this
 * walk cannot follow withholds its field.
 */
export const withoutPrivateInput = (
  input: Record<string, unknown>,
  manifest: Pick<TemplateManifest, 'inputs' | 'bindings'> & { scan?: TemplateManifest['scan'] },
): Record<string, unknown> => {
  const schema = asSchema(manifest.inputs);
  if (opaque(schema)) return {};
  const secrets = secretInputs(manifest);
  const kept = without(stripGuestInput(input as Personalization), schema) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(Object.entries(kept).filter(([name]) => !secrets.has(name)));
};
