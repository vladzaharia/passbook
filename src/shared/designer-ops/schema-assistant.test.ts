import { describe, expect, it } from 'vitest';
import { assistantOpJsonSchema, groupedAssistantOpJsonSchema } from './index.ts';
import { OpSchema } from './schema.ts';
import {
  ASSISTANT_OP_NAMES,
  AssistantOpSchema,
  GroupedAssistantOpSchema,
  STRICT_FORMATS,
  STRICT_KEYWORDS,
} from './schema-assistant.ts';

const BUDGET = 24 * 1024;
const size = (value: unknown) => JSON.stringify(value).length;
const plain = assistantOpJsonSchema();
const grouped = groupedAssistantOpJsonSchema();

function objects(node: unknown, out: Record<string, unknown>[] = []) {
  if (Array.isArray(node)) for (const n of node) objects(n, out);
  else if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.type === 'object') out.push(obj);
    for (const v of Object.values(obj)) objects(v, out);
  }
  return out;
}

describe('assistant op schema', () => {
  it(`model-facing JSON Schema is ${size(plain)} B (budget ${BUDGET})`, () => {
    expect(size(plain)).toBeLessThanOrEqual(BUDGET);
  });

  it(`grouped fallback is ${size(grouped)} B (budget ${BUDGET}) with one anyOf`, () => {
    expect(size(grouped)).toBeLessThanOrEqual(BUDGET);
    expect((grouped as { anyOf: unknown[] }).anyOf.length).toBeGreaterThan(1);
  });

  it('suits strict tools: closed objects with required, no record maps', () => {
    for (const json of [plain, grouped]) {
      const all = objects(json);
      expect(all.length).toBeGreaterThan(10);
      for (const obj of all) {
        expect(obj.additionalProperties).toBe(false);
        expect(Array.isArray(obj.required)).toBe(true);
      }
    }
  });

  it('matches the committed snapshot', async () => {
    await expect(`${JSON.stringify(plain, null, 2)}\n`).toMatchFileSnapshot(
      './__snapshots__/assistant-op-schema.snap',
    );
  });

  it('uses only strict-tool keywords and formats, with no $ref cycle', () => {
    const allowed = new Set<string>(STRICT_KEYWORDS);
    const formats = new Set<string>(STRICT_FORMATS);
    const visit = (node: unknown, path: string) => {
      if (Array.isArray(node)) {
        node.forEach((n, i) => {
          visit(n, `${path}[${i}]`);
        });
        return;
      }
      if (node === null || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties' || key === '$defs') {
          for (const [k, v] of Object.entries(value as object)) visit(v, `${path}.${key}.${k}`);
          continue;
        }
        expect(allowed.has(key), `${path}.${key}`).toBe(true);
        if (key === 'format') expect(formats.has(String(value)), `${path}.format`).toBe(true);
        if (key !== 'enum' && key !== 'const' && key !== 'default') visit(value, `${path}.${key}`);
      }
    };
    for (const json of [plain, grouped]) {
      visit(json, '$');
      const defs = (json.$defs ?? {}) as Record<string, unknown>;
      const refs = (node: unknown): string[] =>
        JSON.stringify(node)
          .match(/"\$ref":"#\/\$defs\/([^"]+)"/g)
          ?.map((m) => m.split('/').pop()?.replace('"', '') ?? '') ?? [];
      const state = new Map<string, 1 | 2>();
      const walk = (name: string) => {
        expect(state.get(name), `cycle at ${name}`).not.toBe(1);
        if (state.get(name) === 2) return;
        state.set(name, 1);
        for (const next of refs(defs[name])) walk(next);
        state.set(name, 2);
      };
      for (const name of Object.keys(defs)) walk(name);
    }
  });

  it('has an example for every model op, and each resolves to a valid full Op', () => {
    const ref = { name: 'a.png' };
    const draft = { name: 'a.png', slot: 'icon', scale: 1, size: 10 };
    const examples: Record<(typeof ASSISTANT_OP_NAMES)[number], unknown> = {
      meta: { op: 'meta', name: 'Gym' },
      style: { op: 'style', style: 'storeCard' },
      display: { op: 'display', part: 'title', expr: '{{tier}}' },
      barcode: {
        op: 'barcode',
        settings: {
          enabled: true,
          format: 'PKBarcodeFormatQR',
          message: { kind: 'scanCode' },
          altText: { kind: 'static' },
          staticMessage: '',
          staticAlt: '',
        },
      },
      image: { op: 'image', slot: 'icon', asset: ref },
      brand: { op: 'brand', part: 'logo', own: true },
      'field-add': { op: 'field-add', group: 'headerFields' },
      'field-remove': { op: 'field-remove', key: 'a' },
      'field-move': { op: 'field-move', key: 'a', group: 'backFields', index: 0 },
      'field-nudge': { op: 'field-nudge', key: 'a', delta: 1 },
      'field-set': { op: 'field-set', key: 'a', patch: { label: 'A' } },
      'field-value': { op: 'field-value', key: 'a', value: 'v' },
      'field-key': { op: 'field-key', key: 'a', to: 'b' },
      'field-source': {
        op: 'field-source',
        key: 'a',
        source: { kind: 'input', name: 'n' },
        optional: false,
      },
      'field-link': { op: 'field-link', key: 'a', on: true, optional: false },
      'input-add': {
        op: 'input-add',
        spec: { name: 't', label: 'T', type: 'text', required: false, default: '', sample: '' },
      },
      'input-set': { op: 'input-set', name: 't', patch: { label: 'T' } },
      'input-remove': { op: 'input-remove', name: 't' },
      'input-move': { op: 'input-move', name: 't', to: 1 },
      'stamps-add': { op: 'stamps-add', art: { filled: ref, empty: ref } },
      'stamps-goal': { op: 'stamps-goal', goal: 10 },
      'stamps-set': { op: 'stamps-set', patch: { tilt: true } },
      'stamps-art': { op: 'stamps-art', slot: 'empty', asset: ref },
      'stamps-input': { op: 'stamps-input', input: 'count' },
      'counter-add': { op: 'counter-add', label: 'Visits' },
      'counter-set': { op: 'counter-set', id: 'v', patch: { size: 5 } },
      'counter-remove': { op: 'counter-remove', id: 'v' },
      'counter-scan': { op: 'counter-scan', id: 'v', kind: 'use', on: true },
      'scan-enable': { op: 'scan-enable' },
      'scan-action-add': { op: 'scan-action-add', kind: 'add' },
      'scan-action-set': { op: 'scan-action-set', id: 'a', patch: { label: 'Go', amount: 2 } },
      'scan-action-kind': { op: 'scan-action-kind', id: 'a', kind: 'take' },
      'scan-action-remove': { op: 'scan-action-remove', id: 'a' },
      'scan-action-move': { op: 'scan-action-move', id: 'a', to: 0 },
      'wallets-omit': { op: 'wallets-omit', target: 'google', entry: 'a', on: true },
    };
    expect(Object.keys(examples).sort()).toEqual([...ASSISTANT_OP_NAMES].sort());
    const resolve = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(resolve);
      if (value === null || typeof value !== 'object') return value;
      const obj = value as Record<string, unknown>;
      if (Object.keys(obj).length === 1 && obj.name === 'a.png') return draft;
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, resolve(v)]));
    };
    for (const [name, op] of Object.entries(examples)) {
      expect(AssistantOpSchema.safeParse(op).success, name).toBe(true);
      expect(GroupedAssistantOpSchema.safeParse(op).success, name).toBe(true);
      expect(OpSchema.safeParse(resolve(op)).success, name).toBe(true);
      expect(AssistantOpSchema.safeParse({ ...(op as object), extra: 1 }).success, name).toBe(
        false,
      );
    }
    expect(AssistantOpSchema.safeParse({ op: 'scan-display' }).success).toBe(false);
  });
});
