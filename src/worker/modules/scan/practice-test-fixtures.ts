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
