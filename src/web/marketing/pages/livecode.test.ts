import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIVE_CODE_MARKETING } from './livecode-copy.ts';
import { liveCodeFrom } from './livecode-from.ts';

describe('LiveCode on the home page: plan', () => {
  it('reads the first plan that has LiveCode', () => {
    expect(liveCodeFrom()).toBe('Included from Season Pass');
  });
});

describe('LiveCode on the home page', () => {
  const html = readFileSync(join(process.cwd(), 'marketing/index.html'), 'utf8');
  it('keeps the no-script words equal to the copy constant', () => {
    expect(html).toContain(`data-lc="name">${LIVE_CODE_MARKETING.name}.<`);
    expect(html).toContain(`data-lc="line">${LIVE_CODE_MARKETING.line}<`);
    expect(html).toContain(`data-lc="from">${liveCodeFrom()}<`);
  });
});
