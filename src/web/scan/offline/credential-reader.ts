import { TagReadSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import type { TagEvidence } from '../../../shared/contracts/scan-batch-item.ts';
import { ECDH_TAG, sealTagEvidence } from '../../../shared/credential-tag-seal.ts';
import { recordFromBase64Url } from '../../../shared/tag-record.ts';
import type { ScanInput } from '../input/types.ts';
import type { CredentialCache, ReaderScope } from './credential-cache.ts';
import { listedTap } from './credential-decision.ts';
import type { OfflineJournal } from './journal.ts';

export interface CredentialReader {
  decide(
    key: string,
    input: ScanInput,
    staffId: string | null,
  ): Promise<'saved' | 'advisory' | 'repeat' | 'online' | 'repair'>;
}

export function credentialReader(
  cache: CredentialCache,
  journal: OfflineJournal,
  reader: () => ReaderScope | null,
  clock: () => number,
): CredentialReader {
  return {
    async decide(key, input, staffId) {
      const start = reader();
      if (
        !start ||
        key !== input.id ||
        input.method !== 'nfc' ||
        input.code !== undefined ||
        input.passId !== undefined ||
        input.local
      )
        return 'online';
      const scope = { ...start };
      const read = TagReadSchema.safeParse(input.tag);
      if (!read.success) return 'online';
      const namespace = `nfc:${scope.scannerId}`;
      const previous = await journal.read(namespace);
      const list = await cache.current();
      if (!list || scope.scopeKey !== list.stamp.scopeKey)
        return previous?.blocked ? 'repair' : 'online';
      const { verified, stamp } = list;
      const { manifest } = verified;
      const { seal, scannerId, generation } = manifest;
      if (scannerId !== scope.scannerId) return 'online';
      if (previous?.blocked && previous.generation === generation) return 'repair';
      const now = clock();
      if (
        (previous && previous.floor > now) ||
        now < manifest.issuedAt ||
        now >= manifest.expiresAt
      )
        return 'online';
      const hit = await listedTap(verified, read.data, now);
      if (!hit) return 'online';
      const rosterless = 'rosterless' in hit && hit.rosterless;
      const decision = rosterless ? 'unverified' : 'listed';
      const sequence = previous?.generation === generation ? previous.sequence + 1 : 1;
      const evidence: TagEvidence = {
        scope: manifest.scope,
        scannerId,
        generation,
        sequence,
        sessionId: scope.sessionId,
        idempotencyKey: key,
        clientTs: now,
        decision,
        ...(rosterless ? { rosterless: true as const } : {}),
        decidedLevel: 'basic',
        policyDigest: manifest.policyDigest,
        grant: hit.grant,
        recordId: hit.recordId,
        entryHash: hit.entryHash,
        read: read.data,
      };
      const pub = await crypto.subtle.importKey(
        'raw',
        recordFromBase64Url(seal.x) as BufferSource,
        ECDH_TAG,
        false,
        [],
      );
      const sealed = await sealTagEvidence(
        pub,
        { orgId: scope.orgId, mode: 'test', scannerId, idempotencyKey: key, kid: seal.kid },
        evidence,
      );
      const until = Math.min(hit.until, manifest.expiresAt, stamp.validUntil);
      const stillEligible = () => {
        const next = reader();
        const at = clock();
        return (
          !!next &&
          next.scopeKey === scope.scopeKey &&
          next.scannerId === scope.scannerId &&
          next.sessionId === scope.sessionId &&
          next.orgId === scope.orgId &&
          at >= now &&
          at < until
        );
      };
      if (!stillEligible()) return 'online';
      const result = await journal.commit({
        namespace,
        previous,
        next: { generation, sequence, floor: now },
        marker: hit.marker,
        now,
        usableUntil: hit.markerUntil,
        stillEligible,
        downloadId: list.id,
        row: {
          key,
          scannerId,
          tail: '',
          method: 'nfc',
          clientTs: now,
          door: decision,
          ...(staffId ? { staffId } : {}),
          tag: {
            recordId: hit.recordId,
            entryHash: hit.entryHash,
            sealed,
            generation,
            sequence,
            stamp: { asOf: stamp.asOf, validUntil: stamp.validUntil, sig: stamp.sig },
          },
        },
      });
      if (result === 'saved' && rosterless) return 'advisory';
      return result === 'stale' ? 'online' : result;
    },
  };
}
