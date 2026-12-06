import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildErrorCatalog } from '../../../tools/lib/error-catalog.ts';
import { PATHS } from '../../shared/developers.ts';
import { PROBLEM_TYPE_BASE } from './model/error-example.ts';
import { loadInputs } from './model/load.ts';
import { buildSite } from './model/site.ts';
import { renderSite } from './render.tsx';

const root = resolve(import.meta.dirname, '../../..');
const files = renderSite(buildSite(loadInputs(root)), 'https://passbook.mobile', '');
const html = (url: string) => files.find((f) => f.url === url && f.file.endsWith('.html'))?.body;
const codes = (buildErrorCatalog() as { codes: { code: string }[] }).codes.map((c) => c.code);

describe('developer error pages', () => {
  it('has a page and a markdown twin for every code in the source', () => {
    expect(codes.length).toBeGreaterThan(100);
    const missing = codes.filter(
      (c) =>
        !html(`${PATHS.errors}/${c}`) || !files.some((f) => f.file === `${PATHS.errors}/${c}.md`),
    );
    expect(missing).toEqual([]);
  });

  it('links every code from the index', () => {
    const index = html(PATHS.errors) ?? '';
    for (const c of codes) expect(index, c).toContain(`href="${PATHS.errors}/${c}"`);
  });

  it('renders a page: what happened, what to do, and an example body whose type is the page', () => {
    const page = html(`${PATHS.errors}/ACCOUNT_DISABLED`) ?? '';
    expect(page).toContain('ACCOUNT_DISABLED');
    expect(page).toContain('What happened');
    expect(page).toContain('What to do');
    expect(page).toContain('Example');
    expect(page).toContain('403');
    expect(page).toContain(`${PROBLEM_TYPE_BASE}ACCOUNT_DISABLED`);
    expect(page).not.toMatch(/ style="/);
  });

  it('gives a code without a guide entry a sentence for what to do', () => {
    for (const c of codes) expect(html(`${PATHS.errors}/${c}`), c).toContain('What to do');
  });
});
