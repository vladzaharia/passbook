import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { markCreated } from '../../ui/created-callout.tsx';
import { startOAuth } from './oauth-connect.tsx';
import { holdSecret } from './setup-handoff.ts';

/** Once a connection exists: the vendor's sign-in, the setup page of a push source, or its own page. */
export function useCreatedRedirect(
  created: { id: string; secret?: string | undefined } | undefined,
  oauth: boolean,
  isPush: boolean,
) {
  const navigate = useNavigate();
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigate once per creation
  useEffect(() => {
    if (!created) return;
    if (created.secret) holdSecret(created.id, created.secret);
    if (oauth && !created.secret && !isPush) {
      // The vendor's sign-in follows; the connection's page offers Connect if it cannot start.
      // A connector that also has a webhook shows its secret and two-sided setup first: leaving for the
      // vendor would wipe the held secret.
      void startOAuth(created.id).catch(() =>
        navigate({
          to: '/admin/connections/$connectionId',
          params: { connectionId: created.id },
          replace: true,
        }),
      );
      return;
    }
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
