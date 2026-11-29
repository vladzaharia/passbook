import { describe, expect, it } from 'vitest';
import { assistantOpJsonSchema, groupedAssistantOpJsonSchema } from './index.ts';
import { OpSchema } from './schema.ts';
import { AssistantOpSchema, GroupedAssistantOpSchema } from './schema-assistant.ts';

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

  it('accepts model ops, rejects extras, and its ops that need no resolution pass OpSchema', () => {
    const ops = [
      { op: 'meta', name: 'Gym' },
      { op: 'field-add', group: 'headerFields' },
      { op: 'field-set', key: 'a', patch: { label: 'A' } },
      { op: 'stamps-goal', goal: 10 },
      { op: 'wallets-omit', target: 'google', entry: 'a', on: true },
    ];
    for (const op of ops) {
      expect(AssistantOpSchema.safeParse(op).success).toBe(true);
      expect(GroupedAssistantOpSchema.safeParse(op).success).toBe(true);
      expect(OpSchema.safeParse(op).success).toBe(true);
      expect(AssistantOpSchema.safeParse({ ...op, extra: 1 }).success).toBe(false);
    }
    expect(AssistantOpSchema.safeParse({ op: 'scan-display' }).success).toBe(false);
    expect(
      AssistantOpSchema.safeParse({ op: 'image', slot: 'icon', asset: { name: 'a.png' } }).success,
    ).toBe(true);
  });
});
