import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../lib/errors.ts';
import { markCreated } from '../../ui/created-callout.tsx';
import { startOAuth } from './oauth-connect.tsx';
import type { OAuthState } from './oauth-states.tsx';
import { holdSecret } from './setup-handoff.ts';

type Created = { id: string; secret?: string | undefined } | undefined;

/**
 * What follows Create. A webhook goes on to its other side, with PassBook's secret held in memory
 * for that page. A vendor that signs in shows the sign-in's states, then leaves for the vendor.
 * Anything else stays on a done view that opens the connection or starts another.
 */
export function useAfterCreate({
  created,
  oauth2,
  isPush,
}: {
  created: Created;
  oauth2: boolean;
  isPush: boolean;
}) {
  const navigate = useNavigate();
  const [oauth, setOauth] = useState<{ state: OAuthState; detail?: string }>();
  const begin = (id: string) => {
    setOauth({ state: 'connecting' });
    startOAuth(id).catch((error: unknown) =>
      setOauth({ state: 'failed', detail: errorMessage(error) }),
    );
  };
  const open = () => {
    if (!created) return;
    markCreated(`connection:${created.id}`);
    void navigate({
      to: '/admin/connections/$connectionId',
      params: { connectionId: created.id },
      ...(created.secret ? { search: { tab: 'webhook' as const } } : {}),
      replace: true,
    });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per creation
  useEffect(() => {
    if (!created) return;
    if (created.secret) holdSecret(created.id, created.secret);
    // A connector that also has a webhook shows its secret first: leaving would wipe the held secret.
    if (oauth2 && !created.secret && !isPush) begin(created.id);
    else if (isPush)
      void navigate({
        to: '/admin/connections/$connectionId/setup',
        params: { connectionId: created.id },
        replace: true,
      });
  }, [created]);
  return { oauth, retry: () => created && begin(created.id), open };
}
