import { z } from 'zod';
import { OP_AREAS } from '@/shared/designer-ops/schema.ts';
import {
  BrandPartSchema,
  InputSpecSchema,
  PassStyleSchema,
  SourceSchema,
} from '@/shared/designer-ops/schema-common.ts';

/**
 * Model-facing op schema for the pass-from-description agent (architecture 2d). The server
 * validates every op with the full `OpSchema`; this one is only what the model sees. The model
 * names images by asset name; the server resolves a name to a `DraftAsset` before it applies.
 *
 * Left out, with the size of each op's JSON Schema (minified, standalone):
 * - scan-display 23.8 KB (the only one over the ~2 KB line)
 * - paper 1.1 KB, paper-slot, paper-back, access-plan-set 1.0 KB, access-rules 0.3 KB, access-suspend 0.4 KB: print
 *   layout and access plans are not description-level edits
 * - scan-flags 0.4 KB, scan-window 0.4 KB, scan-lookup, scan-rolling, live-code: advanced scan behaviour
 * - wallets-role 1.3 KB, wallets-roles 1.3 KB, wallets-type 0.3 KB, wallets-image 0.7 KB,
 *   wallets-class-key, wallets-subtype, wallets-required: per-wallet mapping
 * - list 0.4 KB, pass-prop, dict-prop, sample-set, poster, poster-repair, target: open objects
 *   that strict tools reject, or layout repair
 * Open `patch` objects (field-set, scan-action-set) are narrowed to the keys the agent edits.
 */

const AssetRef = z.strictObject({ name: z.string() });
const ArtSlot = z.enum(['filled', 'empty', 'reward', 'rewardEarned']);
const ScanKind = z.enum(['check_in', 'add', 'take', 'set', 'use_up']);

const ModelSchemas = {
  meta: OP_AREAS.layout.meta,
  style: z.strictObject({ op: z.literal('style'), style: PassStyleSchema }),
  display: OP_AREAS.layout.display,
  barcode: OP_AREAS.layout.barcode,
  image: z.strictObject({ op: z.literal('image'), slot: z.string(), asset: AssetRef.nullable() }),
  brand: z.strictObject({ op: z.literal('brand'), part: BrandPartSchema, own: z.boolean() }),
  'field-add': OP_AREAS.fields['field-add'],
  'field-remove': OP_AREAS.fields['field-remove'],
  'field-move': OP_AREAS.fields['field-move'],
  'field-nudge': OP_AREAS.fields['field-nudge'],
  'field-set': z.strictObject({
    op: z.literal('field-set'),
    key: z.string(),
    patch: z.strictObject({
      label: z.string().optional(),
      value: z.string().optional(),
      textAlignment: z
        .enum(['PKTextAlignmentLeft', 'PKTextAlignmentCenter', 'PKTextAlignmentRight'])
        .optional(),
    }),
  }),
  'field-value': OP_AREAS.fields['field-value'],
  'field-key': OP_AREAS.fields['field-key'],
  'field-source': z.strictObject({
    op: z.literal('field-source'),
    key: z.string(),
    source: SourceSchema,
    optional: z.boolean(),
  }),
  'field-link': OP_AREAS.fields['field-link'],
  'input-add': z.strictObject({ op: z.literal('input-add'), spec: InputSpecSchema }),
  'input-set': z.strictObject({
    op: z.literal('input-set'),
    name: z.string(),
    patch: InputSpecSchema.partial(),
  }),
  'input-remove': OP_AREAS.inputs['input-remove'],
  'input-move': OP_AREAS.inputs['input-move'],
  'stamps-add': z.strictObject({
    op: z.literal('stamps-add'),
    art: z.strictObject({
      filled: AssetRef.optional(),
      empty: AssetRef.optional(),
      reward: AssetRef.optional(),
      rewardEarned: AssetRef.optional(),
    }),
  }),
  'stamps-goal': OP_AREAS.stamps['stamps-goal'],
  'stamps-set': OP_AREAS.stamps['stamps-set'],
  'stamps-art': z.strictObject({
    op: z.literal('stamps-art'),
    slot: ArtSlot,
    asset: AssetRef.nullable(),
  }),
  'stamps-input': OP_AREAS.stamps['stamps-input'],
  'counter-add': OP_AREAS.stamps['counter-add'],
  'counter-set': OP_AREAS.stamps['counter-set'],
  'counter-remove': OP_AREAS.stamps['counter-remove'],
  'counter-scan': OP_AREAS.stamps['counter-scan'],
  'scan-enable': OP_AREAS.scan['scan-enable'],
  'scan-action-add': OP_AREAS.scan['scan-action-add'],
  'scan-action-set': z.strictObject({
    op: z.literal('scan-action-set'),
    id: z.string(),
    patch: z.strictObject({
      label: z.string().optional(),
      kind: ScanKind.optional(),
      input: z.string().optional(),
      amount: z.number().optional(),
      repeat: z.enum(['once', 'daily', 'cooldown', 'always']).optional(),
      confirm: z.boolean().optional(),
    }),
  }),
  'scan-action-kind': OP_AREAS.scan['scan-action-kind'],
  'scan-action-remove': OP_AREAS.scan['scan-action-remove'],
  'scan-action-move': OP_AREAS.scan['scan-action-move'],
  'wallets-omit': OP_AREAS.wallets['wallets-omit'],
} as const;

const entries = Object.entries(ModelSchemas) as [keyof typeof ModelSchemas, z.ZodType][];
const pick = (group: Record<string, unknown>) =>
  entries.filter(([name]) => name in group).map(([, schema]) => schema);
const union = (list: z.ZodType[]) => z.discriminatedUnion('op', list as never);

export const ASSISTANT_OP_NAMES = Object.keys(ModelSchemas) as (keyof typeof ModelSchemas)[];

export const AssistantOpSchema = union(entries.map(([, schema]) => schema));

/** The same ops in one `anyOf` of per-area unions, the fallback when the API rejects one big union. */
export const GroupedAssistantOpSchema = z.union(
  Object.values(OP_AREAS)
    .map((group) => pick(group))
    .filter((list) => list.length > 0)
    .map(union),
);

/** Keywords strict tools accept; anything else is dropped (the full `OpSchema` still enforces it server-side). */
export const STRICT_KEYWORDS = [
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'anyOf',
  'allOf',
  '$ref',
  '$defs',
  'description',
  'default',
  'format',
] as const;
export const STRICT_FORMATS = [
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
] as const;
const KEYWORDS = new Set<string>(STRICT_KEYWORDS);
const FORMATS = new Set<string>(STRICT_FORMATS);

/**
 * Rewrites a schema node for strict tools: `oneOf` becomes `anyOf`, unsupported keywords and formats
 * are dropped. `required` lists only non-optional keys and optionals stay optional, which strict mode accepts.
 */
function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    const name = key === 'oneOf' ? 'anyOf' : key;
    if (!KEYWORDS.has(name)) continue;
    if (name === 'format' && !FORMATS.has(String(value))) continue;
    if (name === 'properties' || name === '$defs') {
      out[name] = Object.fromEntries(
        Object.entries(value as object).map(([k, v]) => [k, strictify(v)]),
      );
    } else if (name === 'enum' || name === 'const' || name === 'default') out[name] = value;
    else out[name] = strictify(value);
  }
  if (out.type === 'object' && out.properties && !out.required) out.required = [];
  return out;
}

function toJson(schema: z.ZodType): Record<string, unknown> {
  return strictify(z.toJSONSchema(schema, { reused: 'ref' })) as Record<string, unknown>;
}

export const assistantOpJsonSchema = () => toJson(AssistantOpSchema);
export const groupedAssistantOpJsonSchema = () => toJson(GroupedAssistantOpSchema);
