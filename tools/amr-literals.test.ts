import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMR_EXEMPT, AMR_SITES } from '../src/worker/platform/amr-sites.ts';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
const TEST_FILE =
  /\.test\.tsx?$|(^|\/)[a-z0-9-]*(?:test-support|fixtures?)\.tsx?$|-test-fixtures\.tsx?$/;
// An amr compared with a literal, `amr IN ('` / `amr = '` in SQL, a literal list of methods, a list of
// methods in a zod enum, or the strong set itself. The web client is R2d's.
const PATTERNS = [
  /amr\s*(?:[!=]==?|<>)\s*'/,
  /'[a-z_]+'\s*(?:[!=]==?|<>)\s*[\w.?]*amr\b/,
  /amr\s+(?:NOT\s+)?(?:IN|=)\s*\(?'/i,
  /amr\s+NOT\s+IN\b/i,
  /case\s+'(?:oidc|magic_link|breakglass|org_sso)'/,
  /\[[^\]]*'oidc'[^\]]*\]\.includes\(/,
  /new Set\(\[[^\]]*'(?:oidc|magic_link)'/,
  /z\.enum\(\[[^\]]*'oidc'/,
  /STRONG_AMR/,
];
const caught = (text: string) => PATTERNS.some((p) => p.test(text));

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}

const hits: string[] = [];
const texts = new Map<string, string>();
for (const dir of ['src/shared', 'src/worker'])
  for (const file of sources(join(root, dir))) {
    const rel = relative(root, file);
    if (TEST_FILE.test(rel) || AMR_EXEMPT.includes(rel)) continue;
    const { text } = stripComments(readFileSync(file, 'utf8'));
    texts.set(rel, text);
    if (PATTERNS.some((p) => p.test(text))) hits.push(rel);
  }

describe('amr literal patterns', () => {
  it.each([
    "switch (x.amr) { case 'oidc': return 1; }",
    "switch (x) { case 'org_sso': break; }",
    "WHERE s.amr <> 'oidc'",
    "WHERE s.amr != 'oidc'",
    "WHERE s.amr NOT IN ('oidc')",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the scanned text is a template literal's source
    'WHERE amr NOT IN ${list}',
    "if ('oidc' <> row.amr) {}",
    "if (a.amr !== 'magic_link') {}",
    "const ok = new Set(['oidc', 'x'])",
  ])('catches %s', (text) => {
    expect(caught(text)).toBe(true);
  });

  it('ignores unrelated text', () => {
    expect(caught("const x = 'oidc';")).toBe(false);
  });
});

describe('amr literals', () => {
  it('classifies every file that compares a sign-in method with a literal', () => {
    expect(hits.filter((f) => !AMR_SITES[f])).toEqual([]);
  });

  it('lists no file that no longer has one', () => {
    expect(Object.keys(AMR_SITES).filter((f) => !hits.includes(f))).toEqual([]);
  });

  it('exempts only the sign-in module and the session producers, by name', () => {
    expect(AMR_EXEMPT.every((f) => !f.endsWith('/'))).toBe(true);
    expect(AMR_EXEMPT).toHaveLength(3);
  });

  it('has org_sso in every widened file', () => {
    for (const [file, site] of Object.entries(AMR_SITES))
      if (site.class === 'widened') expect(texts.get(file)).toContain("'org_sso'");
  });

  it('names the three refusals the auth module keeps', () => {
    for (const f of [
      'src/worker/modules/auth/account-claims.ts',
      'src/worker/modules/auth/repo-sessions.ts',
      'src/worker/modules/auth/repo.ts',
    ])
      expect(AMR_SITES[f]?.class).toBe('refuse');
  });
});
