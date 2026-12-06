import { useEffect } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { feedSource, hasAcceptedFeed } from './feed-source.ts';
import { setAcceptedSource } from './source.ts';

/**
 * Installs the device feed for a paired scanner or operator, once per device, type, mode and template
 * scope; a fresh source replaces it when any of them changes, so the list reloads instead of going stale.
 */
export function useAcceptedFeed(api: ScanApi, session: ScanSession | null): void {
  const id = session?.scanner?.id;
  const type = session?.scanner?.type;
  const mode = session?.scanner?.mode;
  const scope = (session?.templates ?? []).map((t) => t.id).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: mode and scope only re-key the effect, so the source is replaced
  useEffect(() => {
    if (!id || !hasAcceptedFeed(type)) return;
    setAcceptedSource(feedSource(api));
    return () => setAcceptedSource(null);
  }, [api, id, type, mode, scope]);
}
