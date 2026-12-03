import { Validator } from '@cfworker/json-schema';

const byDoc = new WeakMap<object, { components: unknown; validators: Map<string, Validator> }>();

/** Errors from validating `value` against a schema of the OpenAPI document; `#/components/...` refs resolve in `doc`. Validators are built once per document and schema. */
export function validateAgainst(doc: object, schema: object, value: unknown): string[] {
  let cache = byDoc.get(doc);
  if (!cache) {
    cache = {
      components: JSON.parse(JSON.stringify((doc as { components?: unknown }).components ?? null)),
      validators: new Map(),
    };
    byDoc.set(doc, cache);
  }
  const key = JSON.stringify(schema);
  let validator = cache.validators.get(key);
  if (!validator) {
    validator = new Validator(
      { ...JSON.parse(key), components: cache.components },
      '2020-12',
      false,
    );
    cache.validators.set(key, validator);
  }
  const result = validator.validate(value);
  return result.valid ? [] : result.errors.map((e) => `${e.instanceLocation}: ${e.error}`);
}
