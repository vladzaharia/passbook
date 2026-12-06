import { run } from '../../platform/db.ts';
import { kit, member, request, templateId } from './repo-pairing-authority-split-test-fixtures.ts';

export const NOW = 1_700_000_000_000;

export interface KitBody {
  liveSessionId: string;
  testSessionId: string;
  edition: string;
  notFoundCode: string;
  codeSalt: string;
  refill: boolean;
  unmirroredTemplateIds: string[];
  passes: {
    passId: string;
    personaId: string;
    staffId: string | null;
    generation: number;
    codeDigest: string | null;
    mark: string;
  }[];
}

export async function liveSession(
  accepts: unknown = { templateIds: [templateId] },
  orgId = kit.org.id,
  name = 'Front door',
) {
  const id = `live-${kit.fx.ids.token(8)}`;
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     VALUES (?,?,'live',?,'active',?,?,'UTC',?,?)`,
    [id, orgId, name, JSON.stringify(accepts), JSON.stringify({ direction: 'both' }), NOW, NOW],
  );
  return id;
}

export async function staffMember(name: string, orgId = kit.org.id) {
  const id = `staff-${kit.fx.ids.token(8)}`;
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,created_at,updated_at) VALUES (?,?,?,'door','x',?,?,?)`,
    [id, orgId, `${name} ${id}`, NOW, NOW, NOW],
  );
  return id;
}

export async function headers(roles?: Parameters<typeof member>[0]) {
  const actor = await member(roles);
  return { ...actor.session.headers, 'x-passbook-mode': 'test' };
}

export async function sync(h: Record<string, string>, sessionId: string, staffId?: string) {
  const res = await request('POST', '/scan-practice/kits', h, { sessionId, staffId });
  return { status: res.status, body: (await res.json()) as KitBody & { code?: string } };
}

/** Another template of the org with an approved Test release, as the pairing fixture makes the first. */
export async function releasedTemplate(name: string) {
  const id = await kit.scanTemplate(
    name,
    { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
    { releaseModes: ['live'] },
  );
  const [author, reviewer] = [await headers(), await headers()];
  const scope = { orgId: kit.org.id, mode: 'test', provider: 'apple' };
  const base = `/templates/${id}`;
  const cand = await request('POST', `${base}/candidates`, author, {
    ...scope,
    version: (await kit.registry.resolve(id)).version,
  });
  const candidate = (await cand.json()) as { id: string; candidateHash: string };
  const appr = await request('POST', `${base}/candidates/${candidate.id}/approve`, reviewer, {
    ...scope,
    candidateHash: candidate.candidateHash,
  });
  const approval = (await appr.json()) as { id: string };
  const rel = await request('POST', `${base}/releases`, author, {
    ...scope,
    candidateId: candidate.id,
    approvalId: approval.id,
    candidateHash: candidate.candidateHash,
    expectedGeneration: 0,
  });
  if (rel.status !== 201) throw new Error(`release ${rel.status}`);
  return id;
}
