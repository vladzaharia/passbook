export type RequestState = 'pending' | 'invited' | 'done' | 'declined' | 'all';

export interface AccessRequestsSearch {
  /** Absent means Pending. */
  state?: Exclude<RequestState, 'pending'> | undefined;
  q?: string | undefined;
}

const STATES = ['invited', 'done', 'declined', 'all'] as const;

export function parseAccessRequestsSearch(raw: Record<string, unknown>): AccessRequestsSearch {
  const q = typeof raw.q === 'string' && raw.q.trim() ? raw.q.trim() : undefined;
  const state = (STATES as readonly unknown[]).includes(raw.state)
    ? (raw.state as AccessRequestsSearch['state'])
    : undefined;
  return { state, q };
}
