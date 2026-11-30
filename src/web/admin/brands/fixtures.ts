import type { Brand } from '@/shared/contracts/brands.ts';

export const brandFixture = (over: Partial<Brand> = {}): Brand => ({
  id: 'b1',
  default: false,
  name: 'Northside Kids',
  branding: { accent: '#0f766e' },
  logoUrl: null,
  iconUrl: null,
  status: 'active',
  apple: {
    identityId: 'i1',
    passTypeIdentifier: 'pass.mobile.passbook.northsidekids',
    status: 'active',
  },
  google: null,
  templates: 0,
  passes: 120,
  createdAt: 1,
  updatedAt: 1,
  revision: 1,
  ...over,
});

export const orgBrand = (over: Partial<Brand> = {}): Brand =>
  brandFixture({
    id: null,
    default: true,
    name: 'Northside Climbing',
    apple: {
      identityId: 'i0',
      passTypeIdentifier: 'pass.mobile.passbook.northside',
      status: 'active',
    },
    passes: 340,
    ...over,
  });

export const listFixture = (
  items: Brand[],
  slots: { limit: number | null; apple?: number; google?: number } = { limit: 3 },
) => ({
  items,
  nextCursor: null,
  slots: { apple: 1, google: 0, brands: items.length - 1, ...slots },
});
