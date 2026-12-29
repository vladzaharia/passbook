-- Index account, relationship and sharing foreign keys in declared order. Skip null references.

CREATE INDEX beneficiary_invites_fk_issuer_user ON beneficiary_invites (issuer_user_id);

CREATE INDEX pass_profile_policies_fk_release ON pass_profile_policies (release_id);

CREATE INDEX person_card_preferences_fk_profile_assignment_assignment_generation ON person_card_preferences (org_id, mode, profile_id, assignment_id, assignment_generation) WHERE assignment_id IS NOT NULL AND assignment_generation IS NOT NULL;

CREATE INDEX person_corrections_fk_final_review ON person_corrections (final_review) WHERE final_review IS NOT NULL;
CREATE INDEX person_corrections_fk_first_review ON person_corrections (first_review) WHERE first_review IS NOT NULL;

CREATE INDEX person_delegations_fk_relationship_generation ON person_delegations (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX person_delegations_fk_request ON person_delegations (request_id);

CREATE INDEX person_field_versions_fk_field_person ON person_field_versions (field_id, person_id);
CREATE INDEX person_field_versions_fk_write_person_revision ON person_field_versions (write_id, person_id, revision);

CREATE INDEX person_reviewers_fk_designated_by ON person_reviewers (designated_by);

CREATE INDEX profile_access_events_fk_request_decision ON profile_access_events (org_id, mode, pass_id, request_id, decision_id);

CREATE INDEX profile_card_details_fk_assignment_generation ON profile_card_details (org_id, mode, assignment_id, assignment_generation);
CREATE INDEX profile_card_details_fk_binding ON profile_card_details (org_id, mode, binding_id);
CREATE INDEX profile_card_details_fk_relationship_generation ON profile_card_details (org_id, mode, pass_id, relationship_id, relationship_generation);

CREATE INDEX profile_card_views_fk_record ON profile_card_views (org_id, mode, record_id);

CREATE INDEX profile_check_exceptions_fk_case ON profile_check_exceptions (org_id, mode, pass_id, case_id);
CREATE INDEX profile_check_exceptions_fk_event ON profile_check_exceptions (org_id, mode, pass_id, event_id);
CREATE INDEX profile_check_exceptions_fk_relationship_generation ON profile_check_exceptions (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX profile_check_exceptions_fk_scanner ON profile_check_exceptions (scanner_id);
CREATE INDEX profile_check_exceptions_fk_session ON profile_check_exceptions (session_id);
CREATE INDEX profile_check_exceptions_fk_staff ON profile_check_exceptions (staff_id);

CREATE INDEX profile_checks_fk_family_recipient_action ON profile_checks (org_id, mode, family_id, recipient_id, action);

CREATE INDEX profile_customer_returns_fk_id ON profile_customer_returns (org_id, mode, pass_id, id);
CREATE INDEX profile_customer_returns_fk_request ON profile_customer_returns (org_id, mode, pass_id, request_id);

CREATE INDEX profile_customer_stops_fk_id ON profile_customer_stops (org_id, mode, pass_id, id);
CREATE INDEX profile_customer_stops_fk_request ON profile_customer_stops (org_id, mode, pass_id, request_id);

CREATE INDEX profile_decisions_fk_actor_user ON profile_decisions (actor_user_id);
CREATE INDEX profile_decisions_fk_beneficiary_user ON profile_decisions (beneficiary_user_id) WHERE beneficiary_user_id IS NOT NULL;

CREATE INDEX profile_deliveries_fk_request_decision ON profile_deliveries (org_id, mode, pass_id, request_id, decision_id);

CREATE INDEX profile_first_uses_fk_relationship_generation ON profile_first_uses (org_id, mode, pass_id, relationship_id, relationship_generation);

CREATE INDEX profile_grant_fields_fk_request_decision ON profile_grant_fields (org_id, mode, pass_id, request_id, decision_id);

CREATE INDEX profile_help_referrals_fk_attempt ON profile_help_referrals (org_id, mode, pass_id, attempt_id);
CREATE INDEX profile_help_referrals_fk_scanner ON profile_help_referrals (scanner_id);
CREATE INDEX profile_help_referrals_fk_session ON profile_help_referrals (session_id);
CREATE INDEX profile_help_referrals_fk_staff ON profile_help_referrals (staff_id) WHERE staff_id IS NOT NULL;

CREATE INDEX profile_history_views_fk_pass ON profile_history_views (pass_id);
CREATE INDEX profile_history_views_fk_prior_scan ON profile_history_views (prior_scan_id);
CREATE INDEX profile_history_views_fk_view ON profile_history_views (view_id);

CREATE INDEX profile_observations_fk_pass ON profile_observations (pass_id);

CREATE INDEX profile_override_approvals_fk_attempt ON profile_override_approvals (org_id, mode, pass_id, attempt_id);
CREATE INDEX profile_override_approvals_fk_request ON profile_override_approvals (org_id, mode, pass_id, request_id);
CREATE INDEX profile_override_approvals_fk_requester_staff ON profile_override_approvals (requester_staff_id);
CREATE INDEX profile_override_approvals_fk_scanner ON profile_override_approvals (scanner_id);
CREATE INDEX profile_override_approvals_fk_session ON profile_override_approvals (session_id);

CREATE INDEX profile_override_handoffs_fk_challenge ON profile_override_handoffs (org_id, mode, challenge_id);
CREATE INDEX profile_override_handoffs_fk_org_mode_pass ON profile_override_handoffs (org_id, mode, pass_id);

CREATE INDEX profile_relationships_fk_subject_link_subject ON profile_relationships (org_id, mode, subject_link_id, subject_id);

CREATE INDEX profile_requests_fk_pass_policy ON profile_requests (org_id, mode, pass_id, pass_policy_id);
CREATE INDEX profile_requests_fk_relationship_generation ON profile_requests (org_id, mode, pass_id, relationship_id, relationship_generation);

CREATE INDEX profile_review_attempts_fk_relationship_generation ON profile_review_attempts (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX profile_review_attempts_fk_request ON profile_review_attempts (org_id, mode, pass_id, request_id);
CREATE INDEX profile_review_attempts_fk_scanner ON profile_review_attempts (scanner_id);
CREATE INDEX profile_review_attempts_fk_session ON profile_review_attempts (session_id);

CREATE INDEX profile_view_outbox_fk_person ON profile_view_outbox (org_id, mode, person_id);
CREATE INDEX profile_view_outbox_fk_request_id ON profile_view_outbox (org_id, mode, pass_id, request_id, id);

CREATE INDEX profile_viewer_receipts_fk_attempt ON profile_viewer_receipts (org_id, mode, pass_id, attempt_id);
CREATE INDEX profile_viewer_receipts_fk_request_decision ON profile_viewer_receipts (org_id, mode, pass_id, request_id, decision_id);
CREATE INDEX profile_viewer_receipts_fk_scanner ON profile_viewer_receipts (scanner_id);
CREATE INDEX profile_viewer_receipts_fk_session ON profile_viewer_receipts (session_id);
CREATE INDEX profile_viewer_receipts_fk_staff ON profile_viewer_receipts (staff_id);

CREATE INDEX subject_links_fk_person ON subject_links (person_id) WHERE person_id IS NOT NULL;
