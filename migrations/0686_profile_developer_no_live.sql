-- Keep developer organizations in Test on insert and on scope changes.

CREATE TRIGGER beneficiary_invites_developer_no_live BEFORE INSERT ON beneficiary_invites
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER beneficiary_invites_developer_no_live_update BEFORE UPDATE OF org_id, mode ON beneficiary_invites
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER pass_profile_policies_developer_no_live BEFORE INSERT ON pass_profile_policies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER pass_profile_policies_developer_no_live_update BEFORE UPDATE OF org_id, mode ON pass_profile_policies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER pass_profile_policy_epochs_developer_no_live BEFORE INSERT ON pass_profile_policy_epochs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER pass_profile_policy_epochs_developer_no_live_update BEFORE UPDATE OF org_id, mode ON pass_profile_policy_epochs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER person_card_preferences_developer_no_live BEFORE INSERT ON person_card_preferences
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER person_card_preferences_developer_no_live_update BEFORE UPDATE OF org_id, mode ON person_card_preferences
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER person_delegations_developer_no_live BEFORE INSERT ON person_delegations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER person_delegations_developer_no_live_update BEFORE UPDATE OF org_id, mode ON person_delegations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_access_events_developer_no_live BEFORE INSERT ON profile_access_events
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_access_events_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_access_events
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_card_details_developer_no_live BEFORE INSERT ON profile_card_details
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_card_details_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_card_details
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_card_views_developer_no_live BEFORE INSERT ON profile_card_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_card_views_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_card_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_check_exceptions_developer_no_live BEFORE INSERT ON profile_check_exceptions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_check_exceptions_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_check_exceptions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_checks_developer_no_live BEFORE INSERT ON profile_checks
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_checks_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_checks
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_customer_returns_developer_no_live BEFORE INSERT ON profile_customer_returns
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_customer_returns_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_customer_returns
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_customer_stops_developer_no_live BEFORE INSERT ON profile_customer_stops
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_customer_stops_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_customer_stops
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_decisions_developer_no_live BEFORE INSERT ON profile_decisions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_decisions_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_decisions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_deliveries_developer_no_live BEFORE INSERT ON profile_deliveries
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_deliveries_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_deliveries
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_cases_developer_no_live BEFORE INSERT ON profile_desk_cases
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_cases_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_cases
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_challenges_developer_no_live BEFORE INSERT ON profile_desk_challenges
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_challenges_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_challenges
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_events_developer_no_live BEFORE INSERT ON profile_desk_events
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_events_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_events
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_manager_cases_developer_no_live BEFORE INSERT ON profile_desk_manager_cases
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_manager_cases_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_manager_cases
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_permissions_developer_no_live BEFORE INSERT ON profile_desk_permissions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_permissions_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_permissions
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_presentations_developer_no_live BEFORE INSERT ON profile_desk_presentations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_presentations_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_presentations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_desk_proofs_developer_no_live BEFORE INSERT ON profile_desk_proofs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_desk_proofs_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_desk_proofs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_first_uses_developer_no_live BEFORE INSERT ON profile_first_uses
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_first_uses_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_first_uses
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_grant_fields_developer_no_live BEFORE INSERT ON profile_grant_fields
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_grant_fields_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_grant_fields
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_help_referrals_developer_no_live BEFORE INSERT ON profile_help_referrals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_help_referrals_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_help_referrals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_history_views_developer_no_live BEFORE INSERT ON profile_history_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_history_views_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_history_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_kiosk_reset_origins_developer_no_live BEFORE INSERT ON profile_kiosk_reset_origins
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_kiosk_reset_origins_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_kiosk_reset_origins
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_observations_developer_no_live BEFORE INSERT ON profile_observations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_observations_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_observations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_override_approvals_developer_no_live BEFORE INSERT ON profile_override_approvals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_override_approvals_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_override_approvals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_override_handoffs_developer_no_live BEFORE INSERT ON profile_override_handoffs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_override_handoffs_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_override_handoffs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_relationships_developer_no_live BEFORE INSERT ON profile_relationships
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_relationships_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_relationships
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_requests_developer_no_live BEFORE INSERT ON profile_requests
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_requests_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_requests
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_reset_approvals_developer_no_live BEFORE INSERT ON profile_reset_approvals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_reset_approvals_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_reset_approvals
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_reset_fields_developer_no_live BEFORE INSERT ON profile_reset_fields
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_reset_fields_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_reset_fields
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_reset_invitations_developer_no_live BEFORE INSERT ON profile_reset_invitations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_reset_invitations_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_reset_invitations
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_reset_targets_developer_no_live BEFORE INSERT ON profile_reset_targets
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_reset_targets_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_reset_targets
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_reset_views_developer_no_live BEFORE INSERT ON profile_reset_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_reset_views_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_reset_views
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_review_attempts_developer_no_live BEFORE INSERT ON profile_review_attempts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_review_attempts_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_review_attempts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_sharing_families_developer_no_live BEFORE INSERT ON profile_sharing_families
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_sharing_families_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_sharing_families
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_sharing_policies_developer_no_live BEFORE INSERT ON profile_sharing_policies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_sharing_policies_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_sharing_policies
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_view_outbox_developer_no_live BEFORE INSERT ON profile_view_outbox
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_view_outbox_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_view_outbox
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER profile_viewer_receipts_developer_no_live BEFORE INSERT ON profile_viewer_receipts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER profile_viewer_receipts_developer_no_live_update BEFORE UPDATE OF org_id, mode ON profile_viewer_receipts
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER subject_links_developer_no_live BEFORE INSERT ON subject_links
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER subject_links_developer_no_live_update BEFORE UPDATE OF org_id, mode ON subject_links
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER test_people_developer_no_live BEFORE INSERT ON test_people
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER test_people_developer_no_live_update BEFORE UPDATE OF org_id, mode ON test_people
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
