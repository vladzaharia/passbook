import type { CarrierStock } from '../../../shared/contracts/carriers.ts';
import { batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { tenantPassAuthorityParams, tenantPassAuthoritySql } from '../passes/repo-authority.ts';
import { unavailable } from './repo.ts';

const pageSize = 40;

export async function availableStock(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  passId: string,
  cursor?: string,
): Promise<CarrierStock> {
  const { DB: db } = ctx.env;
  const now = ctx.clock.now();
  const params = tenantPassAuthorityParams(authority, now);
  const [pass, people, inventory] = await batch(db, [
    stmt(
      db,
      `SELECT p.owner_user_id IS NULL AND p.holder_email IS NULL
      AND NOT EXISTS (SELECT 1 FROM credential_bindings b WHERE b.org_id=p.org_id AND b.mode=p.mode
        AND b.pass_id=p.id AND b.state='active') AS anonymous
      FROM passes p WHERE p.id=? AND p.mode='test' AND p.status='active'
      AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined=0
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
      AND ${tenantPassAuthoritySql(authority, 'p')}`,
      [passId, ...params],
    ),
    stmt(
      db,
      `SELECT r.id AS relationshipId,r.beneficiary_slot AS slot
      FROM profile_relationships r
      JOIN passes p ON p.id=r.pass_id AND p.org_id=r.org_id AND p.mode=r.mode AND p.owner_generation=r.owner_generation
      JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
      JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
      JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
      JOIN users u ON u.id=person.user_id AND u.status='active'
      WHERE r.pass_id=? AND r.ended_at IS NULL AND r.mode='test' AND ${tenantPassAuthoritySql(authority, 'r')}
      ORDER BY r.beneficiary_slot='self' DESC,r.beneficiary_slot`,
      [passId, ...params],
    ),
    stmt(
      db,
      `SELECT c.id AS carrierId,c.generation AS expectedGeneration,c.profile,t.hint,t.label
      FROM carriers c JOIN carrier_environments e ON e.org_id=c.org_id AND e.mode=c.mode AND e.carrier_id=c.id
      JOIN nfc_tags t ON t.id=e.tag_id AND t.org_id=c.org_id AND t.mode=c.mode AND t.system=e.system
      WHERE c.mode='test' AND c.custody_state='commissioned' AND e.state='commissioned'
      AND t.status='active' AND t.lost_at IS NULL AND c.id>?
      AND EXISTS (SELECT 1 FROM carrier_stock_candidates candidate WHERE candidate.credential_id=e.id)
      AND NOT EXISTS (SELECT 1 FROM carrier_handoffs h WHERE h.org_id=c.org_id AND h.mode=c.mode
        AND h.carrier_id=c.id AND h.expected_generation=c.generation AND h.used_at IS NULL AND h.expires_at>?)
      AND ${tenantPassAuthoritySql(authority, 'c')}
      ORDER BY c.id LIMIT ?`,
      [cursor ?? '', now, ...params, pageSize + 1],
    ),
  ]);
  const target = pass?.results[0] as { anonymous: number } | undefined;
  if (!target) throw unavailable();
  const beneficiaries = people?.results as CarrierStock['beneficiaries'];
  const cards = inventory?.results as CarrierStock['cards'];
  return {
    beneficiaries,
    anonymous: Boolean(target.anonymous) && !beneficiaries.length,
    cards: cards.slice(0, pageSize),
    nextCursor: cards.length > pageSize ? (cards[pageSize - 1]?.carrierId ?? null) : null,
  };
}
