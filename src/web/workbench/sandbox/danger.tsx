import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSession } from '../../lib/session.ts';
import { isStepUp, requestStepUp } from '../../lib/step-up.ts';
import { ConfirmDialog } from '../../ui/alert-dialog.tsx';
import { createFetchClient, OperationsProvider } from '../../ui/operation/index.ts';
import { useToolHost } from '../host/tool-host.tsx';
import { useFollowEnd } from './follow.ts';
import { ACT_COPY, type Act, RunningError, startAct } from './lifecycle.ts';

/**
 * One sandbox action's confirm (the switcher's Danger group and the Sandbox page share it): the
 * consequence, the check, then the call. The page follows the operation to its end (`useFollowEnd`). Loads only when an action is chosen.
 */
function Danger({
  act,
  followId,
  onDone,
  onStarted,
}: {
  act: Act | null;
  /** An operation started elsewhere (a reload) to follow to its end. */
  followId?: string | null;
  onDone: () => void;
  onStarted?: (id: string) => void;
}) {
  const host = useToolHost();
  const csrf = useSession().authed?.csrfToken;
  const queries = useQueryClient();
  const [started, setStarted] = useState<string | null>(null);
  const [showCheck, setShowCheck] = useState(false);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  useFollowEnd(started ?? followId ?? null, host.context.orgId, csrf);
  if (!act) return null;
  const copy = ACT_COPY[act];
  const run = async () => {
    try {
      const op = await startAct(act, slot, setShowCheck);
      setStarted(op.id);
      onStarted?.(op.id);
      void queries.invalidateQueries({ queryKey: ['workbench', 'summary'] });
    } catch (e) {
      if (e instanceof RunningError) {
        setStarted(e.operationId);
        onStarted?.(e.operationId);
        return;
      }
      // The shared dialog asks for the sign-in; its Confirmed button runs this again, once.
      if (isStepUp(e)) {
        requestStepUp({
          signInUrl: (e as { signInUrl?: string }).signInUrl,
          label: copy.title,
          retry: { label: copy.confirmLabel, run },
        });
        // The step-up dialog has taken over: no second error from this one.
        return;
      }
      throw e;
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onDone()}
      title={copy.title}
      description={
        <>
          {copy.description}
          <div ref={setSlot} className={showCheck ? 'mt-3' : 'h-0 overflow-hidden'} />
        </>
      }
      confirmLabel={copy.confirmLabel}
      destructive
      onConfirm={run}
    />
  );
}

/** The sandbox's own operations are the person's (starter rows): read with the session, never the Workbench token. */
export default function SandboxDanger(props: Parameters<typeof Danger>[0]) {
  const csrf = useSession().authed?.csrfToken ?? '';
  const client = useMemo(() => createFetchClient({ csrf: async () => csrf }), [csrf]);
  return (
    <OperationsProvider client={client}>
      <Danger {...props} />
    </OperationsProvider>
  );
}
