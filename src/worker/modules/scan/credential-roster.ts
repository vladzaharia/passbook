import type { CredentialOfflineScope } from '../../../shared/contracts/credential-offline.ts';
import {
  CANDIDATE_LIMIT,
  type CredentialDownload,
  type CredentialManifest,
  type CredentialSubject,
  SUBJECT_TTL_MS,
} from '../../../shared/contracts/credential-roster.ts';
import { credentialPages, rosterMessage } from '../../../shared/credential-roster.ts';
import { rosterKind } from '../../../shared/credential-tag-seal.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { subjectKey } from '../../../shared/tag-record-sign.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { ConflictError } from '../../platform/errors.ts';
import { sha256Hex, toHex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { history } from '../credential-offline/repo-record-trust.ts';
import { type Candidate, candidates, rosterKey } from '../credential-offline/repo-roster.ts';
import { envelopeOf } from '../nfc/keyset-seal.ts';
import { tagsEnabled } from '../nfc/policy.ts';
import { approvedPolicy } from '../nfc/record-catalog.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { localDay } from './counts.ts';
import {
  permitsBasicRecord,
  permitsIssuedRecords,
  recordAdmission,
  recordRuleCheck,
  recordScopeUntil,
} from './credential-permissions.ts';
import { recordPermit } from './credential-permit.ts';
import { credentialEpochOfActor } from './scan-epochs.ts';

type Projected = Omit<CredentialSubject, 'permit'>;

export async function projectSubjects(
  rows: readonly Candidate[],
  resources: string[],
  until: number,
  admittedDay: (row: Candidate) => string | null | Promise<string | null>,
): Promise<Projected[] | null> {
  if (rows.length > CANDIDATE_LIMIT) return null;
  const groups = new Map<string, Projected>();
  for (const row of rows) {
    const day = await admittedDay(row);
    if (!day) continue;
    const t = resources.indexOf(row.template_id);
    if (t < 0 || t > 255) return null;
    let group = groups.get(row.record_id);
    if (!group) {
      group = {
        k: await subjectKey(row.handle),
        r: row.record_id,
        generation: row.generation,
        until: Math.min(row.expires_at, until),
        p: [],
      };
      groups.set(row.record_id, group);
    }
    if (group.generation !== row.generation) return null;
    // A refresh on the same local day must preserve the reader's duplicate marker.
    const h = (await sha256Hex(JSON.stringify(['PBTR-PASS-1', row.record_id, row.id, day]))).slice(
      0,
      32,
    );
    if (group.p.some((p) => p.h === h)) continue;
    if (group.p.length >= 96) return null;
    group.p.push({ h, t });
  }
  const result = [...groups.values()].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  if (result.some((s, i) => i > 0 && result[i - 1]?.k === s.k)) return null;
  return result;
}

/** Called only after requireOfflineList. Credential downloads are always complete, including on a code delta. */
export async function credentialDownload(
  ctx: ServiceContext,
  actor: ScanActor,
  now: number,
  scopeKey: string,
  gateScopes: string[],
  daily: ReadonlySet<string>,
): Promise<CredentialDownload | null> {
  if (
    actor.mode !== 'test' ||
    actor.invalidScannerScope ||
    actor.principal !== 'scanner' ||
    !actor.scanner ||
    !isStaffDeviceRole(actor.scanner.deviceRole) ||
    !permitsBasicRecord(actor, false) ||
    !actor.templateIds.length ||
    actor.templateIds.length > 256
  )
    return null;
  const db = ctx.env.DB;
  const scope: CredentialOfflineScope = {
    orgId: actor.orgId,
    mode: 'test',
    profile: 'basic',
    epoch: 1,
    audience: scopeSessionId(actor) ?? actor.actor.id,
  };
  const [latest] = await history(db, scope);
  if (!latest || latest.compromised_at !== null) return null;
  scope.epoch = latest.epoch;
  const [signer, seal] = await Promise.all([
    rosterKey(db, actor.orgId, 'roster', now),
    rosterKey(db, actor.orgId, 'seal', now),
  ]);
  if (!signer || !seal) return null;
  const active = await approvedPolicy(ctx, scope).catch((error) => {
    if (error instanceof ConflictError) return null;
    throw error;
  });
  if (!active) return null;
  const { snapshot, head, trust } = active;
  const until = Math.min(
    snapshot.expiresAt,
    signer.valid_until,
    seal.valid_until,
    now + SUBJECT_TTL_MS,
    recordScopeUntil(actor, now),
  );
  if (until <= now) return null;
  const resources = [...actor.templateIds];
  const products = snapshot.catalogs.flatMap((c) => c.catalog.products);
  const standalone = products.every((p) => !p.rosterRequired && p.exposureCap !== undefined);
  if (
    standalone &&
    (!permitsBasicRecord(actor, true) ||
      !products.length ||
      products.some((p) => !resources.includes(p.resource) || !daily.has(p.resource)) ||
      !(await permitsIssuedRecords(ctx, actor, head.id, now)))
  )
    return null;
  const denied = new Set(snapshot.denials.map((d) => d.subjectDigest));
  if (!standalone && !(await tagsEnabled(ctx, actor.orgId))) return null;
  const [rows, allowed] = standalone
    ? ([[], () => true] as const)
    : await Promise.all([
        candidates(db, actor, head.id, now, gateScopes),
        recordRuleCheck(ctx, actor),
      ]);
  // A linked pass cannot stand in for a filtered assignment. The primary is first in SQL.
  const primary = new Set<string>();
  const admit = recordAdmission(actor, now);
  const selected = await projectSubjects(rows, resources, until, async (row) => {
    if (denied.has(row.record_id) || !daily.has(row.template_id)) return null;
    if (!row.primary_pass && !primary.has(row.record_id)) return null;
    const match = admit(row);
    if (!match || !(await allowed(row, match.event))) return null;
    if (row.primary_pass) primary.add(row.record_id);
    return match.day;
  });
  if (!selected) return null;
  const subjects: CredentialSubject[] = [];
  for (const subject of selected) {
    // Compact v1 is issued against one pass. Two matches for its product need an online choice.
    if (subject.p.slice(1).some((p) => p.t === subject.p[0]?.t)) continue;
    const permit = await recordPermit(
      ctx,
      actor,
      scopeKey,
      head.digest,
      now,
      subject.until,
      subject.r,
    );
    subjects.push({ ...subject, permit });
  }
  const parts = await credentialPages(subjects);
  if (!parts) return null;
  const manifest: CredentialManifest = {
    scope,
    version: 1,
    purpose: 'admission',
    ...(standalone
      ? {
          standalone: true as const,
          standaloneDay: localDay(now, actor.timeZone),
          standalonePermit: await recordPermit(ctx, actor, scopeKey, head.digest, now, until, null),
        }
      : {}),
    scopeKey,
    scannerId: actor.actor.id,
    generation: credentialEpochOfActor(actor),
    resources,
    policyDigest: head.digest,
    issuedAt: now,
    expiresAt: until,
    signer: signer.kid,
    seal: { kid: seal.kid, use: 'seal', alg: 1, x: seal.public_key },
    pageDigests: parts.pageDigests,
    count: subjects.length,
  };
  const raw = await decryptSecretText(
    await loadKekRing(ctx.env),
    envelopeOf(signer),
    credentialAad(signer.id, actor.orgId, rosterKind(signer.kid)),
  );
  const key = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(raw),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    rosterMessage(manifest),
  );
  return {
    anchor: { trust, signingKey: { kid: signer.kid, use: 'sign', alg: 1, x: signer.public_key } },
    roster: { manifest, snapshot, pages: parts.pages, signature: toHex(new Uint8Array(sig)) },
  };
}
