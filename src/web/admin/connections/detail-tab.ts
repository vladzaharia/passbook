import { useNavigate } from '@tanstack/react-router';
import type { ConnectionDetailSearch } from './search.ts';

/** The open tab: the one in the URL when this connection has it, else its home tab. */
export function useDetailTab(
  search: ConnectionDetailSearch,
  webhook: boolean,
  file: boolean,
  zaps: boolean,
) {
  const navigate = useNavigate();
  const home = file ? 'file' : zaps ? 'zaps' : 'health';
  const missing =
    (search.tab === 'webhook' && !webhook) ||
    (search.tab === 'file' && !file) ||
    (search.tab === 'zaps' && !zaps);
  const tab = missing ? home : (search.tab ?? home);
  const setTab = (next: string) =>
    void navigate({
      to: '.',
      search: { tab: next as NonNullable<ConnectionDetailSearch['tab']> },
      replace: true,
    });
  return { tab, setTab };
}
