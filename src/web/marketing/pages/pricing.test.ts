import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { estimate } from '@/shared/billing/preview/estimate.ts';
import { SIM_MONTHS } from '@/shared/billing/rate/fixtures/index.ts';
import { CATALOG_V1 } from '@/shared/catalog/v1.ts';
import { DOOR_ADDONS, quote } from './pricing-estimator.ts';
import type { PricingCatalog } from './pricing-model.ts';
import { accessHref, autoUpListed, cellTexts, toCatalog } from './pricing-model.ts';
import { plansHtml } from './pricing-render.ts';

const FLOOR = 250000;
/** What `GET /api/v1/catalog` answers: no quote floor, no switches. */
const publicShape = (): PricingCatalog => {
  const { switches: _s, ...rest } = CATALOG_V1 as unknown as Record<string, unknown>;
  return {
    ...rest,
    plans: CATALOG_V1.plans.map(({ quoteFloorMinor: _f, ...p }) => p),
  } as unknown as PricingCatalog;
};
const icons = {
  plan: () => '<svg></svg>',
  row: () => '<svg></svg>',
  accent: () => '#000',
};

describe('pricing estimator', () => {
  const c = toCatalog(publicShape());
  it.each(
    SIM_MONTHS.filter((m) => m.plan !== 'enterprise').map(
      (m) => [`${m.id} ${m.month}`, m] as const,
    ),
  )('%s matches the C3a fixture', (_, m) => {
    const plan = c.plans.find((p) => p.id === m.plan);
    if (!plan) throw new Error(m.plan);
    const e = estimate(c, m.plan, m.usage, {
      addons: m.addons,
      discount: m.discount,
      capMinor: 100_000_000,
    });
    expect(e.totalMinor).toBe(m.expectMinor);
  });

  it('prices a ticked door feature as an add-on where the plan sells it', () => {
    const usage = { live_passes: 100, passes_issued: 500, emails: 500 };
    const plan = c.plans.find((p) => p.id === 'starter');
    if (!plan) throw new Error('starter');
    const none = quote(c, plan, usage, []);
    const some = quote(c, plan, usage, ['desk-approvals']);
    expect(some.ok).toBe(true);
    expect(some.doorAddons).toEqual(['desk-approvals']);
    expect(some.totalMinor).toBeGreaterThan(none.totalMinor);
    expect(DOOR_ADDONS).toContain('desk-approvals');
  });
});

describe('pricing page content', () => {
  it('hides AutoUp unless the catalog lists it on', () => {
    const base = publicShape();
    expect(autoUpListed(base)).toBe(false);
    const on = { ...base, switches: { autoUp: { on: true, listed: true, plans: ['starter'] } } };
    const unlisted = { ...base, switches: { autoUp: { on: true, listed: false, plans: [] } } };
    expect(autoUpListed(on)).toBe(true);
    expect(autoUpListed(unlisted)).toBe(false);
  });

  it('shows Enterprise as Contact us with no price', () => {
    const html = plansHtml(toCatalog(publicShape()), icons);
    expect(html).toContain('Contact us');
    expect(html).toContain(accessHref('enterprise'));
    expect(accessHref('enterprise')).toBe('/access?plan=enterprise');
    const ent = html.slice(html.indexOf('tk-ent'));
    expect(ent).not.toMatch(/\$\s?\d/);
    expect(html).not.toContain(String(FLOOR));
    expect(html).not.toContain('2,500');
  });

  it('words the door rows as add-ons', () => {
    const c = toCatalog(publicShape());
    const all = cellTexts(c, c.rows).flat().join('|');
    expect(all).toMatch(/add-on \$29/);
  });

  it('names no customer', () => {
    const ROOT = process.cwd();
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const p = join(d, n);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
    // Names from the baked customer templates, plus the ones the owner named.
    const fromTemplates = walk(join(ROOT, 'templates'))
      .filter((p) => /henrys-.*pass\.json$/.test(p))
      .flatMap((p) =>
        [...readFileSync(p, 'utf8').matchAll(/"(?:organizationName|name)":\s*"([^"]+)"/g)].flatMap(
          (m) => (m[1] ?? '').split(/\s*·\s*/),
        ),
      );
    const names = [...new Set([...fromTemplates, 'Henry', 'Rain City Fit', 'Rain City'])]
      .map((n) => n.replace(/[’']/g, "'").toLowerCase())
      .filter(Boolean);
    expect(names).toEqual(expect.arrayContaining(["henry's gymnasium", 'rain city fit']));
    const files = [
      ...walk(join(ROOT, 'marketing')),
      ...walk(join(ROOT, 'src/web/marketing')),
    ].filter((p) => !p.endsWith('.test.ts') && /\.(html|ts|css)$/.test(p));
    for (const f of files) {
      const text = readFileSync(f, 'utf8').replace(/[’]/g, "'").toLowerCase();
      for (const n of names) expect(text.includes(n), `${f}: ${n}`).toBe(false);
    }
  });

  it('the AutoUp band keeps `hidden` working where it sets display', () => {
    const css = readFileSync(
      join(process.cwd(), 'src/web/marketing/styles/pricing-04.css'),
      'utf8',
    );
    expect(css).toMatch(/\.au-band\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.au-band\[hidden\]\s*\{\s*display:\s*none/);
  });
});
