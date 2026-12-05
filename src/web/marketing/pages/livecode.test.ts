import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '@/shared/catalog/v1.ts';
import { LIVE_CODE_COPY } from '@/shared/copy/live-code.ts';
import { LIVE_CODE_MARKETING } from './livecode-copy.ts';
import { liveCodeRows, withLiveCodeRows } from './pricing-livecode.ts';
import { tableHtml } from './pricing-render.ts';

const yes = (cells: Record<string, { kind: string }>) =>
  Object.entries(cells)
    .filter(([, c]) => c.kind === 'yes')
    .map(([id]) => id);
const icons = { plan: () => '', row: () => '', accent: () => '#000' };

describe('LiveCode on the pricing page', () => {
  const [base, branded] = liveCodeRows();
  it('shows LiveCode from Season Pass and Branded LiveCode from Backstage', () => {
    expect(yes(base?.cells ?? {})).toEqual(['standard', 'business', 'premium', 'enterprise']);
    expect(yes(branded?.cells ?? {})).toEqual(['business', 'premium', 'enterprise']);
  });
  it('takes the name from the one copy constant', () => {
    expect(base?.label).toBe(LIVE_CODE_COPY.name);
    expect(branded?.label).toBe(`Branded ${LIVE_CODE_COPY.name}`);
  });
  it('adds the rows once and renders them in the table', () => {
    const c = withLiveCodeRows(CATALOG_V1);
    expect(withLiveCodeRows(c).rows).toHaveLength(c.rows.length);
    const html = tableHtml(c, icons);
    expect(html).toContain(`>${LIVE_CODE_COPY.name}<`);
    expect(html).toContain(`>Branded ${LIVE_CODE_COPY.name}<`);
  });
});

describe('LiveCode on the home page', () => {
  const html = readFileSync(join(process.cwd(), 'marketing/index.html'), 'utf8');
  it('keeps the no-script words equal to the copy constant', () => {
    expect(html).toContain(`data-lc="name">${LIVE_CODE_MARKETING.name}.<`);
    expect(html).toContain(`data-lc="line">${LIVE_CODE_MARKETING.line}<`);
    expect(html).toContain(`data-lc="from">${LIVE_CODE_MARKETING.from}<`);
    expect(LIVE_CODE_MARKETING.line).toContain("Screenshots won't scan");
  });
});
