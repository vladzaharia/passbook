-- Index admission, credential and desk foreign keys in declared order. Skip null references.

CREATE INDEX admission_guest_invites_fk_relationship_generation ON admission_guest_invites (org_id, mode, pass_id, relationship_id, relationship_generation);

CREATE INDEX admission_guest_movements_fk_scope_unit ON admission_guest_movements (org_id, mode, scope_id, unit_id);

CREATE INDEX admission_parties_fk_scope_preselection ON admission_parties (org_id, mode, scope_id, preselection_id);

CREATE INDEX admission_party_lines_fk_scope_approval ON admission_party_lines (org_id, mode, scope_id, approval_id) WHERE approval_id IS NOT NULL;
CREATE INDEX admission_party_lines_fk_scope_unit ON admission_party_lines (org_id, mode, scope_id, unit_id);

CREATE INDEX admission_preselections_fk_relationship_generation ON admission_preselections (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX admission_preselections_fk_scope_allowance ON admission_preselections (org_id, mode, scope_id, allowance_id) WHERE allowance_id IS NOT NULL;

CREATE INDEX admission_unit_debits_fk_scope_allowance ON admission_unit_debits (org_id, mode, scope_id, allowance_id);

CREATE INDEX admission_units_fk_pass ON admission_units (pass_id) WHERE pass_id IS NOT NULL;
CREATE INDEX admission_units_fk_scope_sponsor_unit ON admission_units (org_id, mode, scope_id, sponsor_unit_id) WHERE sponsor_unit_id IS NOT NULL;

CREATE INDEX carrier_assignments_fk_person ON carrier_assignments (person_id) WHERE person_id IS NOT NULL;

CREATE INDEX carrier_environments_fk_tag ON carrier_environments (tag_id);

CREATE INDEX carrier_handoffs_fk_relationship_generation ON carrier_handoffs (org_id, mode, pass_id, relationship_id, relationship_generation);

CREATE INDEX carrier_holder_actions_fk_binding ON carrier_holder_actions (org_id, mode, binding_id);
CREATE INDEX carrier_holder_actions_fk_org_mode_pass ON carrier_holder_actions (org_id, mode, pass_id);
CREATE INDEX carrier_holder_actions_fk_profile_assignment_generation ON carrier_holder_actions (org_id, mode, profile_id, assignment_id, generation);

CREATE INDEX credential_bindings_fk_carrier_assignment_assignment_generation ON credential_bindings (org_id, mode, carrier_id, assignment_id, assignment_generation);
CREATE INDEX credential_bindings_fk_carrier_credential ON credential_bindings (org_id, mode, carrier_id, credential_id);
CREATE INDEX credential_bindings_fk_subject ON credential_bindings (org_id, mode, subject_id) WHERE subject_id IS NOT NULL;

CREATE INDEX kiosk_profile_card_views_fk_presentation ON kiosk_profile_card_views (presentation_id);
CREATE INDEX kiosk_profile_card_views_fk_view ON kiosk_profile_card_views (view_id);

CREATE INDEX kiosk_profile_desk_cases_fk_case ON kiosk_profile_desk_cases (org_id, mode, pass_id, case_id);
CREATE INDEX kiosk_profile_desk_cases_fk_challenge ON kiosk_profile_desk_cases (org_id, mode, pass_id, challenge_id);
CREATE INDEX kiosk_profile_desk_cases_fk_presentation ON kiosk_profile_desk_cases (presentation_id);

CREATE INDEX kiosk_profile_desk_handoffs_fk_attempt ON kiosk_profile_desk_handoffs (org_id, mode, pass_id, attempt_id);

CREATE INDEX membership_admission_rules_fk_sponsor_pass ON membership_admission_rules (sponsor_pass_id) WHERE sponsor_pass_id IS NOT NULL;

CREATE INDEX nfc_sun_authority_receipts_fk_authority ON nfc_sun_authority_receipts (org_id, mode, authority_id);

CREATE INDEX passage_commands_fk_lane_generation ON passage_commands (org_id, mode, lane_id, generation);

CREATE INDEX profile_desk_cases_fk_proof ON profile_desk_cases (org_id, mode, pass_id, proof_id);
CREATE INDEX profile_desk_cases_fk_scanner ON profile_desk_cases (scanner_id);
CREATE INDEX profile_desk_cases_fk_session ON profile_desk_cases (session_id);
CREATE INDEX profile_desk_cases_fk_staff ON profile_desk_cases (staff_id);

CREATE INDEX profile_desk_challenges_fk_scanner ON profile_desk_challenges (scanner_id);
CREATE INDEX profile_desk_challenges_fk_session ON profile_desk_challenges (session_id);
CREATE INDEX profile_desk_challenges_fk_staff ON profile_desk_challenges (staff_id);

CREATE INDEX profile_desk_events_fk_case ON profile_desk_events (org_id, mode, pass_id, case_id);
CREATE INDEX profile_desk_events_fk_scanner ON profile_desk_events (scanner_id);
CREATE INDEX profile_desk_events_fk_session ON profile_desk_events (session_id);
CREATE INDEX profile_desk_events_fk_staff ON profile_desk_events (staff_id);

CREATE INDEX profile_desk_manager_cases_fk_case ON profile_desk_manager_cases (org_id, mode, pass_id, case_id);

CREATE INDEX profile_desk_permissions_fk_staff ON profile_desk_permissions (staff_id);

CREATE INDEX profile_desk_presentations_fk_case ON profile_desk_presentations (org_id, mode, pass_id, case_id);
CREATE INDEX profile_desk_presentations_fk_proof ON profile_desk_presentations (org_id, mode, pass_id, proof_id);
CREATE INDEX profile_desk_presentations_fk_scanner ON profile_desk_presentations (scanner_id);
CREATE INDEX profile_desk_presentations_fk_session ON profile_desk_presentations (session_id);
CREATE INDEX profile_desk_presentations_fk_staff ON profile_desk_presentations (staff_id);

CREATE INDEX profile_desk_proofs_fk_actor_user ON profile_desk_proofs (actor_user_id);
CREATE INDEX profile_desk_proofs_fk_relationship_generation ON profile_desk_proofs (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX profile_desk_proofs_fk_request ON profile_desk_proofs (org_id, mode, pass_id, request_id);

CREATE INDEX profile_kiosk_reset_origins_fk_badge ON profile_kiosk_reset_origins (badge_id);
CREATE INDEX profile_kiosk_reset_origins_fk_case ON profile_kiosk_reset_origins (org_id, mode, pass_id, case_id);

CREATE INDEX profile_reset_approvals_fk_actor_user ON profile_reset_approvals (actor_user_id);
CREATE INDEX profile_reset_approvals_fk_invitation ON profile_reset_approvals (org_id, mode, pass_id, invitation_id);

CREATE INDEX profile_reset_fields_fk_request_invitation_approval ON profile_reset_fields (org_id, mode, pass_id, request_id, invitation_id, approval_id);

CREATE INDEX profile_reset_invitations_fk_case ON profile_reset_invitations (org_id, mode, pass_id, case_id);
CREATE INDEX profile_reset_invitations_fk_event ON profile_reset_invitations (org_id, mode, pass_id, event_id);
CREATE INDEX profile_reset_invitations_fk_relationship_generation ON profile_reset_invitations (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX profile_reset_invitations_fk_scanner ON profile_reset_invitations (scanner_id);
CREATE INDEX profile_reset_invitations_fk_session ON profile_reset_invitations (session_id);
CREATE INDEX profile_reset_invitations_fk_staff ON profile_reset_invitations (staff_id);

CREATE INDEX profile_reset_targets_fk_invitation ON profile_reset_targets (org_id, mode, pass_id, invitation_id);
CREATE INDEX profile_reset_targets_fk_scanner ON profile_reset_targets (scanner_id);
CREATE INDEX profile_reset_targets_fk_session ON profile_reset_targets (session_id);
CREATE INDEX profile_reset_targets_fk_staff ON profile_reset_targets (staff_id);

CREATE INDEX profile_reset_views_fk_request_invitation_approval ON profile_reset_views (org_id, mode, pass_id, request_id, invitation_id, approval_id);
CREATE INDEX profile_reset_views_fk_scanner ON profile_reset_views (scanner_id);
CREATE INDEX profile_reset_views_fk_session ON profile_reset_views (session_id);
CREATE INDEX profile_reset_views_fk_staff ON profile_reset_views (staff_id);

CREATE INDEX scan_presentations_fk_binding ON scan_presentations (org_id, mode, binding_id);
CREATE INDEX scan_presentations_fk_relationship_generation ON scan_presentations (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX scan_presentations_fk_scanner ON scan_presentations (scanner_id);
CREATE INDEX scan_presentations_fk_session ON scan_presentations (session_id);

CREATE INDEX shared_sun_claims_fk_holder ON shared_sun_claims (holder_id);
CREATE INDEX shared_sun_claims_fk_issuer ON shared_sun_claims (issuer_id);
CREATE INDEX shared_sun_claims_fk_relationship_generation ON shared_sun_claims (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX shared_sun_claims_fk_target ON shared_sun_claims (target_id);

CREATE INDEX shared_sun_handles_fk_relationship_generation ON shared_sun_handles (org_id, mode, pass_id, relationship_id, relationship_generation);
CREATE INDEX shared_sun_handles_fk_subject ON shared_sun_handles (org_id, mode, subject_id);

CREATE INDEX shared_sun_holder_actions_fk_binding ON shared_sun_holder_actions (org_id, mode, binding_id);
CREATE INDEX shared_sun_holder_actions_fk_org_mode_pass ON shared_sun_holder_actions (org_id, mode, pass_id);

CREATE INDEX shared_sun_targets_fk_issuer_org ON shared_sun_targets (issuer_org_id);
CREATE INDEX shared_sun_targets_fk_keyset ON shared_sun_targets (keyset_id);

CREATE INDEX shared_sun_verdicts_fk_handle ON shared_sun_verdicts (org_id, mode, handle_id);
CREATE INDEX shared_sun_verdicts_fk_scanner ON shared_sun_verdicts (scanner_id);
CREATE INDEX shared_sun_verdicts_fk_session ON shared_sun_verdicts (session_id);

CREATE INDEX tag_record_catalogs_fk_org ON tag_record_catalogs (org_id);

CREATE INDEX tag_record_exposures_fk_trust ON tag_record_exposures (trust_id);

CREATE INDEX tag_record_issues_fk_assignment_generation ON tag_record_issues (org_id, mode, assignment_id, assignment_generation);
CREATE INDEX tag_record_issues_fk_catalog ON tag_record_issues (catalog_id);
CREATE INDEX tag_record_issues_fk_credential ON tag_record_issues (org_id, mode, credential_id);

CREATE INDEX ticket_reservations_fk_pass ON ticket_reservations (pass_id) WHERE pass_id IS NOT NULL;
