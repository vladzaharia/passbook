import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_V1 } from '@/shared/catalog/v1.ts';
import type { PricingCatalog } from './pricing-model.ts';
import { toCatalog } from './pricing-model.ts';

const icons = { plan: () => '<svg></svg>', row: () => '<svg></svg>', accent: () => '#000' };
const catalog = () => {
  const { switches: _s, ...rest } = CATALOG_V1 as unknown as Record<string, unknown>;
  return toCatalog({
    ...rest,
    plans: CATALOG_V1.plans.map(({ quoteFloorMinor: _f, ...p }) => p),
  } as unknown as PricingCatalog);
};

/** Makes innerHTML throw on a raw string, as Chrome does under require-trusted-types-for. */
const strict = (el: HTMLElement) => {
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get: () => desc?.get?.call(el),
    set(v: unknown) {
      if (typeof v === 'string') throw new TypeError('requires TrustedHTML');
      desc?.set?.call(el, String(v));
    },
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('pricing estimator markup', () => {
  it('renders through the marketing policy', async () => {
    vi.resetModules();
    vi.stubGlobal('trustedTypes', {
      createPolicy: (_n: string, r: { createHTML(s: string): string }) => ({
        createHTML: (s: string) => ({ toString: () => r.createHTML(s) }),
      }),
    });
    const { mountEstimator } = await import('./pricing-estimator.ts');
    const root = document.createElement('div');
    strict(root);
    const orig = root.querySelector.bind(root);
    root.querySelector = ((sel: string) => {
      const el = orig(sel);
      if (el && sel === '.est-out') strict(el as HTMLElement);
      return el;
    }) as typeof root.querySelector;
    mountEstimator(root, catalog(), icons);
    expect(root.querySelector('.est-out .best')).not.toBeNull();
    const form = root.querySelector('form') as HTMLFormElement;
    expect(() => form.dispatchEvent(new Event('input', { bubbles: true }))).not.toThrow();
    expect(root.querySelector('.est-out .bars')).not.toBeNull();
  });

  it('escapes quotes in a catalog id', async () => {
    const { DOOR_ADDONS, mountEstimator } = await import('./pricing-estimator.ts');
    const c = catalog();
    const base = c.addons.find((a) => a.id === 'desk-approvals');
    if (!base) throw new Error('desk-approvals');
    const id = `x"y'z`;
    c.addons = [{ ...base, id }];
    DOOR_ADDONS.push(id);
    try {
      const root = document.createElement('div');
      mountEstimator(root, c, icons);
      const box = root.querySelector<HTMLInputElement>('input[name="door"]');
      expect(box?.value).toBe(id);
      expect(root.querySelectorAll('input[name="door"]')).toHaveLength(1);
    } finally {
      DOOR_ADDONS.pop();
    }
  });
});
