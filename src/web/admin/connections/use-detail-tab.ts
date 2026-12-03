import { useNavigate } from '@tanstack/react-router';
import type { ConnectionDetailSearch } from './search.ts';
import type { syncTabs } from './sync-capabilities.ts';

/** The open tab: one the connector does not declare falls back to the home tab. */
export function useDetailTab(
  search: ConnectionDetailSearch,
  shown: { webhook: boolean; file: boolean; zaps?: boolean } & ReturnType<typeof syncTabs>,
) {
  const navigate = useNavigate();
  const home = shown.file ? 'file' : shown.zaps ? 'zaps' : 'health';
  const asked = search.tab;
  const tab =
    asked && asked in shown && !shown[asked as keyof typeof shown] ? home : (asked ?? home);
  const setTab = (next: string) =>
    void navigate({
      to: '.',
      search: { tab: next as NonNullable<ConnectionDetailSearch['tab']> },
      replace: true,
    });
  return [tab, setTab] as const;
}
