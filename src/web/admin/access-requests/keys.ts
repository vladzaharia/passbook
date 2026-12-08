import type { RequestState } from './search.ts';

/** Query keys, kept apart from the fetchers so the sidebar's chunk carries no schemas. */
export const requestKeys = {
  all: ['access-requests'] as const,
  list: (state: RequestState, q: string) => ['access-requests', 'list', state, q] as const,
  detail: (id: string) => ['access-requests', 'detail', id] as const,
  count: ['access-requests', 'count'] as const,
};
