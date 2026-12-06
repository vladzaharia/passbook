import { describe, expect, it } from 'vitest';
import { importErrorMessage, PreviewRequestSchema, UpdateManifestSchema } from './templates.ts';

describe('importErrorMessage', () => {
  it('maps codes to sentences and never shows a raw code', () => {
    expect(importErrorMessage(null)).toBeNull();
    expect(importErrorMessage('IMPORT_INVALID')).toBe(
      'The package has errors. Fix them and upload again.',
    );
    expect(importErrorMessage('SOMETHING_NEW')).not.toContain('SOMETHING_NEW');
  });
});

const nested = (levels: number): Record<string, unknown> => {
  let value: unknown = 'x';
  for (let i = 1; i < levels; i++) value = { a: value };
  return { a: value };
};

describe('template body depth', () => {
  it('accepts a manifest and a preview input at the limit and refuses deeper', () => {
    expect(UpdateManifestSchema.safeParse({ manifest: nested(32) }).success).toBe(true);
    expect(UpdateManifestSchema.safeParse({ manifest: nested(33) }).success).toBe(false);
    expect(PreviewRequestSchema.safeParse({ input: nested(32) }).success).toBe(true);
    expect(PreviewRequestSchema.safeParse({ input: nested(33) }).success).toBe(false);
  });
});
