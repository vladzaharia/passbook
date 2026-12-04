import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../../../passkit/types.ts';
import { behaviors } from '../build-check.ts';
import { generatedSource } from '../sync.ts';
import { validateManifest } from './manifest.ts';
import { withoutFamily } from './manifest-identity.ts';

describe('baked packages as uploads', () => {
  it('has templates to check', () => {
    expect(generatedSource.templates.length).toBeGreaterThan(0);
  });

  it.each(generatedSource.templates.map((t) => [t.slug, t] as const))(
    '%s passes the uploaded-manifest rules',
    (_slug, t) => {
      // Export drops the flag and the family (see templatePackage); nothing else may differ.
      const { blueprint: _flag, ...manifest } = withoutFamily(t.manifest);
      const errors = validateManifest(manifest, t.passJson as PassJson, {
        uploaded: true,
        behaviors,
      }).filter((i) => i.severity === 'error');
      expect(errors).toEqual([]);
    },
  );

  it('refuses a baked manifest uploaded verbatim with its family', () => {
    const t = generatedSource.templates.find(
      (x) => (x.manifest.display as { family?: unknown } | undefined)?.family !== undefined,
    );
    if (!t) throw new Error('No baked template carries a family');
    const { blueprint: _flag, ...manifest } = t.manifest;
    const codes = validateManifest(manifest, t.passJson as PassJson, {
      uploaded: true,
      behaviors,
    })
      .filter((i) => i.severity === 'error')
      .map((i) => i.code);
    expect(codes).toContain('MANIFEST_FAMILY');
  });
});
