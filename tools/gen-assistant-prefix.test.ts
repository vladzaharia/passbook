import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bakedTemplates } from '../src/generated/baked-templates.ts';
import { buildAssistantPrefix, renderAssistantPrefix } from './gen-assistant-prefix.ts';

describe('assistant prefix', () => {
  it('is stable across two builds and matches the committed file', async () => {
    const [a, b] = [await buildAssistantPrefix(), await buildAssistantPrefix()];
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    const committed = readFileSync(
      resolve(import.meta.dirname, '../src/generated/assistant-prefix.ts'),
      'utf8',
    );
    expect(committed).toBe(renderAssistantPrefix(a));
  });

  it('holds nothing volatile above breakpoint 1: no date, org or id text', async () => {
    const { system, tools } = await buildAssistantPrefix();
    const text = `${system}\n${JSON.stringify(tools)}`;
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(text).not.toMatch(/\b(?:org|run|thread|template)_[0-9a-z]{6,}/i);
    expect(text).not.toMatch(/henry/i);
    // `{{input}}` is template binding syntax the model must learn; only JS leaks and volatile bindings fail.
    expect(text).not.toMatch(/\$\{/);
    expect(text).not.toMatch(/\{\{\s*(?:org|run|thread|now|date|today|clock|id)\b/i);
  });

  it('carries the seven strict tools and the whole blueprint catalog', async () => {
    const { system, tools } = await buildAssistantPrefix();
    expect((tools as { name: string; strict: boolean }[]).map((t) => [t.name, t.strict])).toEqual([
      ['get_blueprint', true],
      ['get_template', true],
      ['check_draft', true],
      ['set_test_input', true],
      ['get_pass', true],
      ['check_pass_change', true],
      ['finish', true],
    ]);
    const count = bakedTemplates.filter((t) => t.blueprint).length;
    expect(system).toContain(`Blueprint catalog (${count})`);
    expect(system.match(/^- starter-/gm)).toHaveLength(count);
  });
});
