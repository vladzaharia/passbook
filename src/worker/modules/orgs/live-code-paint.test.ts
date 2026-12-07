import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgLiveCodePaint } from './live-code-paint.ts';

const state = vi.hoisted(() => ({ setting: 'foil', entitled: false }));

vi.mock('../settings/service.ts', () => ({
  getOrgSettings: async () => ({ 'branding.liveCode': state.setting }),
}));
vi.mock('../../platform/entitlements.ts', () => ({
  entitlementsOf: async () => ({}),
  isEntitled: () => state.entitled,
}));
vi.mock('./brand.ts', () => ({ orgBrandOf: async () => ({ accent: '#0e7490' }) }));

const ctx = {} as ServiceContext;

describe('orgLiveCodePaint', () => {
  beforeEach(() => {
    state.setting = 'foil';
    state.entitled = false;
  });

  it('is Foil Run when the org chose foil', async () => {
    state.entitled = true;
    expect(await orgLiveCodePaint(ctx, 'o')).toBeNull();
  });

  it('is Foil Run when brand is stored but the plan lacks brand.liveCode', async () => {
    state.setting = 'brand';
    expect(await orgLiveCodePaint(ctx, 'o')).toBeNull();
  });

  it('paints from the brand accent for both themes when chosen and entitled', async () => {
    state.setting = 'brand';
    state.entitled = true;
    const paint = await orgLiveCodePaint(ctx, 'o');
    expect(paint?.light.ring).toHaveLength(3);
    expect(paint?.dark.ring).toHaveLength(3);
    expect(paint?.light.head).toMatch(/^#[0-9a-f]{6}$/i);
    expect(paint?.light).not.toEqual(paint?.dark);
  });
});

describe('orgLiveCodePaint reads', () => {
  it('uses the accent the caller already has', async () => {
    state.setting = 'brand';
    state.entitled = true;
    const withKnown = await orgLiveCodePaint(ctx, 'o', null, '#be123c');
    const fallback = await orgLiveCodePaint(ctx, 'o');
    expect(withKnown?.light.ring[0]).not.toEqual(fallback?.light.ring[0]);
  });
});
