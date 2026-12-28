import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { bindingCheck } from '../scan/repo-presentation-proof.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { KioskDeskOpen } from './profile-desk-types.ts';
import { type KioskPresentationProof, kioskPresentationChecks } from './profile-presentations.ts';
import { basicCaseChecks } from './repo-profile-desk-cases.ts';

export function kioskCardGuard(
  ctx: ServiceContext,
  actor: ScanActor,
  kiosk: KioskDeskOpen,
  second: KioskPresentationProof | null,
  caseId: string,
  save: boolean,
  now: number,
) {
  if (kiosk.basic && !second)
    return scanWriteGrant(ctx, actor, {
      purpose: save ? 'org_mode.scan.card_save' : 'org_mode.scan.card_view',
      now,
      target: kiosk.handoff.attempt.passId,
      checks: basicCaseChecks(kiosk, caseId, now),
    });
  if (!second || !kiosk.presentation) throw new Error('Missing kiosk tap.');
  return scanWriteGrant(ctx, actor, {
    purpose: save ? 'org_mode.scan.card_save' : 'org_mode.scan.card_view',
    now,
    target: second.passId,
    checks: [
      ...kioskPresentationChecks(actor, second, now),
      bindingCheck(kiosk.presentation, now),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k
        JOIN profile_desk_cases c ON c.id=k.case_id AND c.org_id={org} AND c.mode={mode} AND c.pass_id=k.pass_id
        JOIN scan_presentations original ON original.id=k.presentation_id AND original.org_id={org} AND original.mode={mode} AND original.pass_id=k.pass_id AND original.state='used'
        JOIN scan_presentations next ON next.id=? AND next.org_id={org} AND next.mode={mode} AND next.pass_id=k.pass_id
          AND next.created_at>c.created_at AND next.id<>original.id AND next.binding_id=original.binding_id
          AND next.binding_revision=original.binding_revision AND next.assignment_id=original.assignment_id
          AND next.assignment_generation=original.assignment_generation AND next.credential_id=original.credential_id
          AND next.credential_generation=original.credential_generation
        WHERE k.org_id={org} AND k.mode={mode} AND k.case_id=? AND k.pass_id=?)`,
        [second.id, caseId, second.passId],
      ),
    ],
  });
}

export function kioskFreshCardRead(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  firstId: string,
  secondId: string,
) {
  return first(
    db,
    `SELECT 1 FROM kiosk_profile_desk_cases k JOIN profile_desk_cases c ON c.org_id=k.org_id AND c.mode=k.mode AND c.pass_id=k.pass_id AND c.id=k.case_id
    JOIN scan_presentations s ON s.org_id=k.org_id AND s.mode=k.mode AND s.pass_id=k.pass_id AND s.id=? AND s.created_at>c.created_at
    WHERE k.org_id=? AND k.mode=? AND k.case_id=? AND k.presentation_id=? AND s.id<>k.presentation_id`,
    [secondId, actor.orgId, actor.mode, caseId, firstId],
  );
}

export function kioskCardOutcomeGuard(
  ctx: ServiceContext,
  actor: ScanActor,
  kiosk: KioskDeskOpen,
  caseId: string,
  viewId: string,
  now: number,
) {
  if (kiosk.basic)
    return scanWriteGrant(ctx, actor, {
      purpose: 'org_mode.scan.card_outcome',
      now,
      target: kiosk.handoff.attempt.passId,
      checks: basicCaseChecks(kiosk, caseId, now, viewId),
    });
  return scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.card_outcome',
    now,
    target: kiosk.presentation.passId,
    checks: [
      ...kiosk.presentation.manager.bindingChecks,
      bindingCheck(kiosk.presentation, now),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k JOIN scan_presentations s
        ON s.id=k.presentation_id AND s.org_id={org} AND s.mode={mode} AND s.pass_id=k.pass_id AND s.state='used'
        JOIN kiosk_profile_card_views v ON v.org_id={org} AND v.mode={mode} AND v.pass_id=k.pass_id AND v.view_id=?
        JOIN scan_presentations latest ON latest.id=v.presentation_id AND latest.org_id={org} AND latest.mode={mode} AND latest.pass_id=v.pass_id AND latest.state='used'
        JOIN nfc_tag_sun n ON n.tag_id=latest.tag_id AND n.ctr=latest.counter AND n.keyset_id=latest.keyset_id AND n.key_version=latest.key_version
        JOIN nfc_tag_keysets ks ON ks.id=n.keyset_id AND ks.disabled_at IS NULL
        JOIN nfc_tag_keys kv ON kv.keyset_id=n.keyset_id AND kv.version=n.key_version AND kv.state<>'retired'
        WHERE k.org_id={org} AND k.mode={mode} AND k.case_id=? AND k.pass_id=? AND s.id=? AND s.expires_at>? AND latest.expires_at>?)`,
        [viewId, caseId, kiosk.presentation.passId, kiosk.presentation.id, now, now],
      ),
    ],
  });
}
