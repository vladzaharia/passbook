import { useEffect, useRef } from 'react';
import { SIGN_IN_CARD_COPY } from '@/shared/copy/login-reasons.ts';
import { Button } from '../ui/index.ts';
import { goTo } from './goto.ts';

/** The provider's page is opening: a status line in the kit's busy button, and the way back. */
export function RedirectFace({
  provider,
  path,
  onEmail,
  busy,
}: {
  provider: string;
  /** Already checked: a same-origin /auth/ path. */
  path: string;
  onEmail: () => void;
  busy: boolean;
}) {
  // StrictMode runs effects twice in dev; a second assign would abort the first navigation.
  const went = useRef<string | null>(null);
  useEffect(() => {
    if (went.current === path) return;
    went.current = path;
    goTo(path);
  }, [path]);
  return (
    <div className="flex flex-1 flex-col justify-center gap-4">
      <div role="status">
        <Button className="w-full" variant="outline" loading disabled>
          {SIGN_IN_CARD_COPY.opening(provider)}
        </Button>
      </div>
      <Button variant="link" className="self-center" onClick={onEmail} disabled={busy}>
        {SIGN_IN_CARD_COPY.useEmailInstead}
      </Button>
    </div>
  );
}
