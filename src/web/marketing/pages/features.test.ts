import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { featurePlans } from './features-plans.ts';

describe('/features plan chips', () => {
  const html = readFileSync(join(process.cwd(), 'marketing/features.html'), 'utf8');
  it('keeps the no-script chip text equal to the plan data', () => {
    for (const [id, text] of Object.entries(featurePlans())) {
      expect(text, id).not.toBeNull();
      expect(html).toContain(`data-from="${id}">${text}<`);
    }
  });
  it('names no Greenlight and no absolute URL', () => {
    expect(html).not.toMatch(/greenlight/i);
    expect(html).not.toMatch(/https?:\/\//);
  });
});
