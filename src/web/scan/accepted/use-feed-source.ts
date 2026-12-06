import { useEffect } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { feedSource, hasAcceptedFeed } from './feed-source.ts';
import { setAcceptedSource } from './source.ts';

/** Installs the device feed for a paired scanner or operator, once per device and type; removed when either changes. */
export function useAcceptedFeed(api: ScanApi, session: ScanSession | null): void {
  const id = session?.scanner?.id;
  const type = session?.scanner?.type;
  useEffect(() => {
    if (!id || !hasAcceptedFeed(type)) return;
    setAcceptedSource(feedSource(api));
    return () => setAcceptedSource(null);
  }, [api, id, type]);
}
