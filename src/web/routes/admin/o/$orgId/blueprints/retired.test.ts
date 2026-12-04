import { describe, expect, it } from 'vitest';
import { Route as Detail } from './$blueprintId.tsx';
import { Route as Use } from './$blueprintId_.use.tsx';

type Before = (a: { params: Record<string, string>; search: unknown }) => void;
const thrown = (before: Before | undefined, blueprintId: string) => {
  try {
    before?.({ params: { orgId: 'o1', blueprintId }, search: {} });
  } catch (e) {
    return e as { options?: { params?: { blueprintId?: string } } };
  }
  return undefined;
};

describe('blueprint pages for a retired id', () => {
  for (const [name, route] of [
    ['detail', Detail],
    ['use', Use],
  ] as const) {
    it(`redirects the ${name} page to Membership and leaves other ids alone`, () => {
      const before = (route.options as { beforeLoad?: Before }).beforeLoad;
      expect(thrown(before, 'baked:starter-poster-generic')?.options?.params?.blueprintId).toBe(
        'baked:starter-generic',
      );
      expect(thrown(before, 'baked:starter-generic')).toBeUndefined();
      expect(thrown(before, 'baked:starter-nope')).toBeUndefined();
    });
  }
});
