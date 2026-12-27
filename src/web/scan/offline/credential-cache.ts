import type {
  CredentialDownload,
  RosterAnchor,
} from '../../../shared/contracts/credential-roster.ts';
import { type VerifiedRoster, verifyCredentialRoster } from '../../../shared/credential-roster.ts';
import { PIN_KEY } from './journal.ts';
import type { RosterMeta } from './roster.ts';
import type { KeyValue } from './wipe.ts';

const PACK_KEY = 'credential:roster';

interface Cursor {
  anchor: RosterAnchor;
  serverScope: string;
  localScope: string;
  generation: number;
  issuedAt: number;
  watermark: number;
  id: string;
}

export interface StoredDownload {
  id: string;
  roster: CredentialDownload['roster'];
  stamp: RosterMeta;
}
export interface ReaderScope {
  scannerId: string;
  orgId: string;
  sessionId: string | null;
  scopeKey: string;
}

export interface CachedList extends StoredDownload {
  verified: VerifiedRoster;
}
export interface CredentialCache {
  replace(download: CredentialDownload | undefined, stamp: RosterMeta): Promise<void>;
  current(): Promise<CachedList | null>;
}

export function credentialCache(
  meta: KeyValue,
  scope: () => ReaderScope | null,
  clock: () => number,
  prune?: (now: number) => Promise<void>,
): CredentialCache {
  let cached: CachedList | null = null;
  let lastTime = 0;
  async function inspect(pack: StoredDownload, pin: Cursor) {
    const reader = scope();
    const now = clock();
    if (
      !reader ||
      !pack ||
      !pin ||
      !pin.id ||
      pin.id !== pack.id ||
      pin.id !== pack.roster.signature ||
      pin.localScope !== reader.scopeKey ||
      now < lastTime ||
      now < pin.issuedAt ||
      pack.stamp.scopeKey !== reader.scopeKey ||
      pack.stamp.validUntil <= now ||
      pack.stamp.asOf !== pin.issuedAt ||
      pack.roster.manifest.issuedAt !== pin.issuedAt ||
      pin.anchor.trust.scope.orgId !== reader.orgId
    )
      return null;
    lastTime = now;
    const verified = await verifyCredentialRoster(pack.roster, pin.anchor, now, {
      scannerId: reader.scannerId,
      audience: reader.sessionId ?? reader.scannerId,
      generation: pin.generation,
      scopeKey: pin.serverScope,
      floor: pin.issuedAt,
      watermark: pin.watermark,
    });
    return verified ? { ...pack, verified } : null;
  }

  async function install(download: CredentialDownload | undefined, stamp: RosterMeta) {
    cached = null;
    const previous = (await meta.get(PIN_KEY)) as Cursor | undefined;
    // A partial or invalid refresh never resurrects the last accepted subject set.
    if (previous) await meta.set(PIN_KEY, { ...previous, id: '' });
    await meta.remove(PACK_KEY);
    if (!download) return;
    const { anchor, roster } = download;
    const id = roster.signature;
    const pin: Cursor = {
      anchor,
      id,
      serverScope: roster.manifest.scopeKey,
      localScope: stamp.scopeKey,
      generation: roster.manifest.generation,
      issuedAt: roster.manifest.issuedAt,
      watermark: roster.snapshot.denialWatermark,
    };
    if (
      previous &&
      (previous.generation > pin.generation ||
        previous.issuedAt > pin.issuedAt ||
        (previous.anchor.trust.scope.audience === anchor.trust.scope.audience &&
          (previous.anchor.trust.scope.epoch > anchor.trust.scope.epoch ||
            (previous.anchor.trust.scope.epoch === anchor.trust.scope.epoch &&
              previous.watermark > pin.watermark))))
    )
      return;
    const pack = { id, roster, stamp };
    const checked = await inspect(pack, pin);
    if (!checked) return;
    await meta.setMany([
      [PIN_KEY, pin],
      [PACK_KEY, pack],
    ]);
    await prune?.(stamp.asOf);
    cached = checked;
  }

  return {
    async replace(download, stamp) {
      const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
      if (locks) return locks.request('passbook-credential-roster', () => install(download, stamp));
      await install(download, stamp);
    },
    async current() {
      const now = clock();
      const reader = scope();
      if (!reader || now < lastTime) return null;
      const pin = (await meta.get(PIN_KEY)) as Cursor | undefined;
      if (!pin?.id || pin.localScope !== reader.scopeKey) return null;
      if (
        cached &&
        cached.id === pin.id &&
        cached.verified.manifest.scopeKey === pin.serverScope &&
        cached.stamp.scopeKey === reader.scopeKey &&
        cached.verified.manifest.scannerId === reader.scannerId &&
        cached.verified.manifest.scope.orgId === reader.orgId &&
        cached.verified.manifest.scope.audience === (reader.sessionId ?? reader.scannerId) &&
        now >= cached.verified.manifest.issuedAt &&
        now < cached.verified.manifest.expiresAt &&
        now < cached.stamp.validUntil
      ) {
        lastTime = now;
        return cached;
      }
      const pack = await meta.get(PACK_KEY);
      if (!pack) return null;
      cached = await inspect(pack as StoredDownload, pin);
      return cached;
    },
  };
}
