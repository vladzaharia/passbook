import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { markCreated } from '../../ui/created-callout.tsx';
import { holdSecret } from './setup-handoff.ts';

/**
 * The new connection's page replaces the wizard in history. A webhook goes on to its other side:
 * PassBook's secret waits in memory for the page that shows it.
 */
export function useCreatedRedirect(
  created: { id: string; secret?: string | undefined } | undefined,
  isPush: boolean,
) {
  const navigate = useNavigate();
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigate once per creation
  useEffect(() => {
    if (!created) return;
    if (created.secret) holdSecret(created.id, created.secret);
    if (isPush) {
      void navigate({
        to: '/admin/connections/$connectionId/setup',
        params: { connectionId: created.id },
        replace: true,
      });
      return;
    }
    markCreated(`connection:${created.id}`);
    void navigate({
      to: '/admin/connections/$connectionId',
      params: { connectionId: created.id },
      ...(created.secret ? { search: { tab: 'webhook' as const } } : {}),
      replace: true,
    });
  }, [created]);
}
