import { useLayoutEffect, useState } from 'react';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { Button } from '../../../ui/button.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { ProfileReview } from './profile-review.tsx';

export function OptionalDetails({ api, scanId, at }: { api: ScanApi; scanId: string; at: number }) {
  const [state, setState] = useState<'available' | 'reading' | 'closed'>('available');
  const deadline = at + 15000;
  useLayoutEffect(() => {
    const hide = () => setState('closed');
    const visibility = () => {
      if (document.hidden) hide();
    };
    const timer = setTimeout(hide, Math.min(15000, deadline - Date.now()));
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('offline', hide);
    if (document.hidden || deadline <= Date.now()) hide();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('offline', hide);
    };
  }, [deadline]);
  if (state === 'closed') return null;
  if (state === 'available')
    return (
      <Button
        variant="outline"
        onClick={() => setState(Date.now() < deadline ? 'reading' : 'closed')}
      >
        Shared details
      </Button>
    );
  return (
    <ProfileReview api={api} attemptId={scanId} optional onFinish={() => setState('closed')} />
  );
}

export function RecordOptionalDetails({
  api,
  session,
  outcome: o,
}: {
  api: ScanApi;
  session: ScanSession;
  outcome: ScanOutcome;
}) {
  if (
    !o.optionalView ||
    o.replay ||
    o.kind !== 'ok' ||
    !o.scanId ||
    o.at === null ||
    session.principal !== 'scanner' ||
    session.state !== 'ready' ||
    session.scanner?.mode !== 'test' ||
    !session.staff ||
    session.staff.pinResetRequired
  )
    return null;
  return (
    <OptionalDetails
      key={JSON.stringify([
        o.scanId,
        session.scanner.id,
        session.workspace?.session.id,
        session.event?.id,
        session.staff.id,
        session.staff.role,
        session.staff.assurance,
      ])}
      api={api}
      scanId={o.scanId}
      at={o.at}
    />
  );
}
