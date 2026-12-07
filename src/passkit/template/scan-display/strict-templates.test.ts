import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TemplateManifest } from '../../types.ts';
import { bakedSlugs, TEMPLATES_ROOT } from '../baked-fixtures.ts';
import { EXAMPLES } from './examples.ts';
import { ScanDisplayDocSchema } from './schema.ts';

const manifestOf = (slug: string): TemplateManifest =>
  JSON.parse(readFileSync(join(TEMPLATES_ROOT, slug, 'wallet.template.json'), 'utf8'));

describe('the strict write schema accepts every shipped scan screen', () => {
  it.each(bakedSlugs())('templates/%s', (slug) => {
    const display = manifestOf(slug).scan?.display;
    if (display === undefined) return;
    const parsed = ScanDisplayDocSchema.safeParse(display);
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it.each(EXAMPLES.map((e) => [e.id, e] as const))('example %s', (_id, example) => {
    const parsed = ScanDisplayDocSchema.safeParse(example.display);
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});
