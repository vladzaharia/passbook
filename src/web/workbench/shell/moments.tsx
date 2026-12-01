import { useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { POLARIS_ID_COPY } from '@/shared/copy/auth-page.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { WB_SANDBOX_COPY } from '@/shared/copy/workbench-sandbox.ts';
import { WB_STATES } from '@/shared/copy/workbench-states.ts';
import { PATHS } from '@/shared/developers.ts';
import { Buddy } from '../../ui/art/index.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import { mintKey } from '../console/sandbox-actions.ts';
import { hasFreshKey, onFreshKey, takeFreshKey } from '../host/fresh-key.ts';
import { keyRefusal, keysChanged, onRefusal } from '../host/token.ts';
import { KeyReveal } from '../sandbox/key-reveal.tsx';

// Shell pieces only some sessions see, in their own chunk (WB_SHELL_BUDGET).

/** Signed out, at the sidebar's foot: the buddy waves over one line and Sign in. */
export function SignInCard({ next }: { next: string }) {
  return (
    <div className="relative mx-3 mt-16 mb-3 rounded-lg border border-dashed border-border-strong bg-surface-page px-3.5 pt-3 pb-3.5">
      <div aria-hidden className="absolute -top-px right-4 h-0 w-16">
        <Buddy size="sm" scene="wave" mood="happy" state="login" at="end" />
      </div>
      <p className="mb-2.5 text-sm font-medium text-fg-strong">{WB_STATES.signedOut.title}</p>
      <Button
        asChild
        size="sm"
        iconStart={<KeyRound aria-hidden />}
        className="w-full max-lg:min-h-11 pointer-coarse:min-h-11"
      >
        <a href={`/auth/oidc/start?next=${encodeURIComponent(next)}`}>{POLARIS_ID_COPY.signIn}</a>
      </Button>
    </div>
  );
}

/** The session behind the token ended: one banner, the page kept, back to this URL after. */
export function SessionGoneBanner() {
  const here = `${location.pathname}${location.search}${location.hash}`;
  return (
    <Callout
      tone="warning"
      title={WB_STATES.sessionExpired.title}
      actionsAside
      className="mb-4"
      actions={
        <Button asChild variant="outline" size="sm">
          <a href={`/login?next=${encodeURIComponent(here)}&reason=expired`}>
            {WB_STATES.sessionExpired.action}
          </a>
        </Button>
      }
    />
  );
}

/** A background refresh of the contexts failed: the open tool stays, this says so. */
export function StaleContextsNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <Callout
      tone="warning"
      title={WB_STATES.failed.stale}
      actionsAside
      className="mb-4"
      actions={
        <Button variant="outline" size="sm" onClick={onRetry}>
          {STATE_COPY.retry}
        </Button>
      }
    />
  );
}

/**
 * The sandbox's token mint answered 409: the key is gone or out of date. One banner with the action:
 * Make a key (the secret shown once here), or Roll when a usable key already exists.
 */
export function SandboxKeyBanner({ orgId, csrf }: { orgId: string; csrf: string }) {
  const C = WB_SANDBOX_COPY.keyBanner;
  const refusal = useSyncExternalStore(
    onRefusal,
    () => keyRefusal(orgId),
    () => null,
  );
  const queries = useQueryClient();
  const [state, setState] = useState<'idle' | 'working' | 'shown' | 'failed'>('idle');
  const [made, setMade] = useState<string | null>(null);
  // The secret is taken out of the holder at once: shown here until dismissed, never again.
  useEffect(() => {
    const take = () => {
      if (hasFreshKey(orgId)) setMade(takeFreshKey(orgId));
    };
    take();
    return onFreshKey(take);
  }, [orgId]);
  const secret = made;
  if (!refusal && !secret) return null;
  const make = async () => {
    setState('working');
    try {
      const key = await mintKey(csrf);
      if (key === null) return setState('shown');
      setMade(key);
      setState('idle');
      keysChanged(orgId);
      await queries.invalidateQueries({ queryKey: ['workbench'] });
    } catch {
      setState('failed');
    }
  };
  if (secret)
    return (
      <div className="mb-4 flex flex-col gap-2">
        <KeyReveal secret={secret} />
        <Button
          variant="outline"
          size="sm"
          className="self-start max-lg:min-h-11 pointer-coarse:min-h-11"
          onClick={() => setMade(null)}
        >
          {C.done}
        </Button>
      </div>
    );
  return (
    <Callout
      tone="warning"
      title={state === 'shown' ? C.shown : state === 'failed' ? C.failed : C.missing}
      actionsAside
      className="mb-4"
      actions={
        state === 'shown' ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="max-lg:min-h-11 pointer-coarse:min-h-11"
          >
            <a href={PATHS.keys}>{C.roll}</a>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="max-lg:min-h-11 pointer-coarse:min-h-11"
            disabled={state === 'working'}
            onClick={() => void make()}
          >
            {C.make}
          </Button>
        )
      }
    />
  );
}
