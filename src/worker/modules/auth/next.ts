import { homeFor, safeNextPath } from '../../../shared/next.ts';
import { allowStepUpNext } from './step-up-attempt.ts';

export { homeFor };

/** Same-origin relative path or null; the step-up done page only with a valid attempt. */
export const safeNext = (input: string | null | undefined): string | null =>
  allowStepUpNext(safeNextPath(input));

/** The sign-in page, carrying a safe next (and any other query first). */
export function loginPath(next: string | null | undefined, query = ''): string {
  const safe = safeNext(next);
  const params = [query, safe ? `next=${encodeURIComponent(safe)}` : ''].filter(Boolean);
  return params.length ? `/login?${params.join('&')}` : '/login';
}
