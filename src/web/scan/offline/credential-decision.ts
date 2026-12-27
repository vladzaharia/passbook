import type { RecordSnapshot } from '../../../shared/contracts/credential-offline.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { trustedKey } from '../../../shared/credential-offline.ts';
import type { VerifiedRoster } from '../../../shared/credential-roster.ts';
import { tagEntryHash } from '../../../shared/credential-tag-seal.ts';
import {
  ALG_P256,
  entryActiveAt,
  recordExpiresMs,
  recordFromBase64Url,
} from '../../../shared/tag-record.ts';
import {
  canonicalRecordUid,
  subjectKey,
  TAG_TECH,
  verifyTagRecord,
} from '../../../shared/tag-record-sign.ts';

function productOf(snapshot: RecordSnapshot, catalog: number, product: number, now: number) {
  const definition = snapshot.catalogs.find((entry) => entry.catalog.version === catalog)?.catalog;
  const p = definition?.products.find((term) => term.product === product);
  return p?.purpose === 'admission' &&
    p.action === 'check-in' &&
    p.rosterRequired &&
    p.minimumProof === 'record' &&
    p.risk === 'repeatable' &&
    p.validFrom <= now &&
    now < p.validUntil
    ? p
    : null;
}

/** A signed Type 2 record can corroborate a repeatable claim. It never authenticates the physical chip. */
export async function listedTap(bundle: VerifiedRoster, read: TagRead, now: number) {
  const { scope, resources } = bundle.manifest;
  if (
    scope.profile !== 'basic' ||
    read.type !== 'type2' ||
    read.tech !== 'a' ||
    !read.uid ||
    read.incomplete ||
    read.uidRandom ||
    read.source === 'keyboard' ||
    read.record?.location !== 'type2' ||
    read.record.state !== 'present' ||
    (read.ndef &&
      (read.ndef.type !== 'U' ||
        !/^https:\/\/passbook\.mobile\/t\/[A-Za-z0-9_-]{22}$/.test(read.ndef.value)))
  )
    return null;
  const uid = canonicalRecordUid(read.uid);
  const { snapshot } = bundle;
  const proof = await verifyTagRecord({
    orgId: scope.orgId,
    mode: scope.mode,
    tech: TAG_TECH.type2,
    uid,
    bytes: recordFromBase64Url(read.record.bytes),
    nowMs: now,
    recognizes: (c, p) => !!productOf(snapshot, c, p, now),
    keys: (kid) => {
      const key = trustedKey(bundle.anchor.trust, 'record', kid, now);
      return key ? { alg: ALG_P256, key: recordFromBase64Url(key.publicKey) } : null;
    },
  });
  if (!proof.ok || snapshot.denials.some((d) => d.subjectDigest === proof.id)) return null;
  const person = bundle.subjects.get(await subjectKey(proof.record.handle));
  if (!person || person.r !== proof.id || now >= person.until) return null;
  const eligible = proof.record.entries.flatMap((unit) => {
    if (!entryActiveAt(proof.record.issued, unit, now)) return [];
    const term = productOf(snapshot, unit.catalog, unit.product, now);
    if (!term) return [];
    return person.p.filter((p) => resources[p.t] === term.resource).map((pass) => ({ unit, pass }));
  });
  const [choice] = eligible;
  if (eligible.length !== 1 || !choice) return null;
  const { catalog, product, unit } = choice.unit;
  const entryHash = await tagEntryHash(proof.id, catalog, product, unit);
  return {
    recordId: proof.id,
    entryHash,
    marker: choice.pass.h,
    until: recordExpiresMs(proof.record),
  };
}
