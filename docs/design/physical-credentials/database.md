# Records, constraints and transaction boundaries

**Design only.** Existing business tables and authority grants stay in D1. Add the following logical tables in separately owned future migrations. The detailed SQL excerpts are illustrative fragments, unsuitable for direct deployment. They omit coordinated trigger inventories, grants and retention rules. A financial subledger has a separate owner and does not use a foreign key across stores.

## Storage conventions

Keep `migrations/0001_platform.sql:credentials` exclusively for the platform's encrypted service credentials. The new `issued_credentials` rows represent audience-bound presentations. They have mode and issuer-specific lifecycle controls and cannot be read by the envelope-rewrapping code as stored secrets.

- Unless explicitly private, each new D1 table has `id TEXT PRIMARY KEY` (UUIDv7), `org_id TEXT NOT NULL REFERENCES orgs(id)`, `mode TEXT CHECK(mode IN ('test','live')) NOT NULL`, `created_at INTEGER NOT NULL` in Unix ms and a unique parent key `(org_id,mode,id)`. A reference named in the tables below denotes a foreign key. Carry that scope through every child and index the child-side columns. For an existing parent with no matching scoped key, add a compatible unique index or an explicit guarded parent check before writing. Never accept tenant or mode from the request body as authority.
- Prefix every unique business key and access index below by `(org_id,mode)` unless a private or global boundary is specified. A “live” uniqueness condition includes unresolved reservations and suspension where a replacement might otherwise overlap. Enforce with partial indexes and state predicates. Use integer amounts and counts, positive generations, half-open time ranges `[from,until)` and fixed enums. Use byte strings for machine digests and bounded encrypted references for sensitive material.
- A mutable security-sensitive record has a trigger-maintained epoch for the specific dependency, plus separate lifecycle and key generations. A version number chosen by an API client is never authority. Changes that return to an old value still advance the epoch. For historical and financial data use restricted deletion, explicit retention and immutable compensating events. Do not inherit cascade deletion from a pass or organization.
- Private tables carry `id`, mode, timestamps and their indicated keys. Enforce mode in their foreign keys to mode-bearing records. The personal account, its single profile, media and field history are global exceptions. Enforce live-only references to them from every scoped record, including assignments and grants. Test-mode principals use synthetic fixtures outside the personal directory. References to existing global users are single-column FKs to `users(id)`, which has no mode. Never transfer permissions across modes through that link. Put private joins behind a dedicated principal, table restrictions and projection DTOs. No tenant read can follow a key from one issuer to another. Use scoped aliases at service boundaries even when internal IDs exist.

## Private recovery, carrier and certificate tables

| Table | Required fields and links | Identity or invariant |
| --- | --- | --- |
| `people` | `user_id → users, status, recovery_policy, proofing_ref?, recovery_epoch, profile_revision` | Unique non-null immutable user FK. Exactly one current profile per personal account across all live issuers. Account-global, no test access. |
| Field revisions, portraits and delivery | `person_fields`, `person_field_versions`, `person_media`, `profile_requests`, `profile_grant_fields`, `profile_destinations`, `profile_change_log`, `profile_deliveries`, `profile_access_events` | [Private scope, source versions and delivery constraints](person-profile.md). Keep synthetic test fixtures disjoint. |
| `subject_links` | `person_id, org_id, subject_id → credential_subjects, ended_at?` | One active recovery link for an issuer subject. The link alone grants no disclosure. Guardian authority uses a distinct delegation. |
| `profile_relationships` | `org_id, subject_link_id, subject_id, relationship_id, relationship_generation, kind, pass_id?, beneficiary_slot?, separate_resource_ref?, started_at, ended_at?` | For `pass` require one scoped pass and slot. Other kinds require one distinct enrollment or identity resource and no pass. One open generation and unique org/mode/alias/generation. [Ownership transitions](pass-sharing.md) never revive a closed relationship. |
| `pass_profile_policies` | `org_id, pass_id, policy_id, policy_version, family_id, action, release_ref, required, ask_at, effective_at, retired_at?, epoch` | Tenant-scoped. FK to the exact issued pass and reviewed policy version. One open version per pass/action/family. Require `required IN (0,1)` and `ask_at IN ('when_added','first_scan')`, both non-null. Include both in the scoped FK to the approved option set and in the request digest. No answers. |
| `profile_grant_presentations` | `grant_id, revision, channel, scope_kind` | [Explicit channel limits](pass-sharing.md). Unique grant/revision/channel. Use exactly one mode, `channel` or `named_cards`. Allow named sets only on physical channels. Require a separate unique parent key including mode of restriction for the child FK. |
| `profile_grant_cards` | `grant_id, revision, channel, scope_kind, assignment_id, generation, binding_id, binding_generation` | Require `scope_kind='named_cards'` and composite FK to that exact header. Unique header plus assignment/binding tuple. Require current owner and matching scope. On activation require a nonempty named set. Empty, missing or contradictory scope always denies. |
| `identity_claims` | `person_id, issuer_ref, kind, encrypted_value_ref, proof_ref, assurance, verified_at, valid_until, status, version` | Unique person/issuer/kind/version. Index status and expiry. Preserve assertion provenance. |
| `disclosure_consents` | `profile_relationship_id, pass_id?, pass_profile_policy_id?, policy_version, policy_epoch, action, issuer_ref, audience_ref, purpose, kind, request_id?, actor_user_id, delegation_id?, delegation_revision?, revision, fields_digest, terms_digest, granted_at, expires_at, withdrawn_at?` | FK to the exact relationship generation. For every pass grant require a composite scoped FK to the exact pass policy, version and action, including direct grants. Check epoch on use. Include policy and action in revision and effective uniqueness with relationship, audience, purpose, kind and one-time request when applicable. One effective revision per scope. A consumed one-time request cannot be revised. For delegated grants require a scoped FK to the exact delegation revision, actor and relationship. Both delegation columns are null for the beneficiary acting directly. |
| `profile_decision_uses` | `decision_id, request_id, operation_id, grant_id, bound_at` | Immutable consumption of one [advance decision](pass-sharing.md). Unique by decision and by grant. Scoped FKs require matching request, pass, policy, relationship and generation. Bind and create the one-time grant atomically. Track failed or spent views in the existing evidence. |
| First qualifying entry | `profile_check_scopes(first_operation_id?, first_line_ref?, triggered_at?, channel?, credential_revision?, binding_ref?, binding_generation?, request_id, revision)` | Keep prompt timing (`triggered_at`) separate from the first successful entry. In the same [successful admission batch](pass-sharing.md), set the immutable operation and line once on the base scope. Pin the channel and applicable credential and binding versions. Other scan outcomes leave it untouched. Index committed markers awaiting processing. |
| `profile_visit_receipts` | `operation_id, line_ref, relationship_id, generation, recipient_ref, family_id, request_id, decision_revision, destination_id, delivery_id, state, revision` | Unique operation, non-null line, beneficiary generation, recipient and purpose family in scoped mode. Keep this identity stable across approvals and addresses. FKs to the current authorization and delivery. Index by state and due time. Only a confirmed unsent cancellation can be replaced. Never resend sent or uncertain work. |
| One-time disclosure | `profile_access_events(grant_id, revision, operation_id, request_digest, result_ref, expires_at)` | Partial unique index on grant/revision for successful one-time redemption. One grant binds all fields in one request. Keep the result reference private. Return status only on retry. No second retrieval of one-time values. |
| `person_delegations` | `person_id, delegate_user_id, profile_relationship_id, revision, purpose, audience_ref, fields_digest, action, valid_from, valid_until, revoked_at?` | One immutable scope per [delegated action](pass-sharing.md), FK to the exact beneficiary relationship generation. Unique ID, revision, delegate and relationship tuple. Index by delegate, relationship and action. Require a live, verified source of authority. End the old revision on change. |
| `carrier_lots` | `supplier_ref, order_ref, sku, mask, os_build, route_profile, manifest_digest, acceptance_state` | Unique supplier/order/lot digest. Approved configuration required. |
| `carriers` | `lot_id, inventory_ref, profile, custody_state, generation, suspended_at?, retired_at?` | Unique inventory reference per mode. Restricted fulfillment lookup. |
| `carrier_environments` | `carrier_id, slot, system, route_profile, manifest_ref, key_ref, generation, state, measured_free_bytes` | Unique carrier/slot and verified component enrollment reference. No dual credential by serial inference. |
| `carrier_assignments` | `carrier_id, kind, person_id?, loan_ref?, org_id?, bearer_issue_id?, starts_at, ends_at?, returned_at?, closed_at?, authority_generation` | Exactly one target. Registered requires person only. Loan requires loan reference only. Bearer requires issuer org and scoped issue only. One open episode per carrier including holds. Unique carrier/generation, increasing. Reject overlap. Bound loans and bearer episodes. |
| `person_card_preferences` | `person_id → people, assignment_id?, generation?, revision, updated_at` | One private row per person. Nullable assignment and generation together. Composite FK to registered assignment with same owner and generation. No disclosure or selection effect. No test data in live preferences. |
| `carrier_reservations` | `org_id, reservation_alias, job_id, assignment_id, generation, carrier_id, edition_id, pass_id?, beneficiary_ref?, expires_at, state` | Private mapping to a provisional assignment. Unique scoped alias, job and unresolved carrier. Hold uncertain reservations past expiry until disposition. Reuse no closed generation. |
| `card_editions` | `org_id, release_id?, version, kind, stock_spec, design_digest, field_policy_digest, state` | Immutable issuer approval per version. Only non-personal generic stock can omit a scoped template release. |
| `impression_previews` | `org_id, reservation_id, edition_id, beneficiary_ref, consent_id, revision_set_digest, front_digest, back_digest, approved_at, expires_at, consumed_at?` | One immutable approved preview per print grant. Scope beneficiary, exact fields, version set and release to that reserved generation. Consume by comparison and swap in release grant, same job recovers. |
| `card_impressions` | `carrier_id, assignment_id, generation, org_id, job_id, reservation_id, preview_id?, stock_lot_id, edition_id, template_release_id?, front_digest, back_digest, consent_id?, revisions_digest?, image_digest?, print_ref, expires_at?, state, outdated_at?, disposition_ref?` | Composite assignment, carrier and generation FK. Unique print reference and non-null consent, one copy per authorized job, one live impression per assignment. Pin lot, issuer, mode, nullable issuer release and consent. Immutable inputs. Index by grant and expiry. No clear identity fields. |
| `impression_fields` and `impression_events` | `impression_id, grant_field_id, source_version_id` or `impression_id, seq, state, actor_ref, event_at, proof_ref` | One revision per approved field per impression. Verify same relationship and subject. Restrict history and references to retention period. Events append only, unique sequence and proof. Generic stock has no identity fields. |
| `credential_components` | `environment_id, org_id, credential_id → issued_credentials, assignment_id, generation, state` | One active component per physical credential. Prove same carrier and mode for environment and assignment. Per-environment fan-out index for loss. Digital delivery stays in provider records. A separately provisioned digital key has its own credential and key origin. |
| `shared_sun_media` | `environment_id, issuer_org_id, mode, tag_id, enrollment_generation, counter_writer_generation, state` | Unique environment and unique (issuer org, mode, tag). Scoped FK to the private `nfc_tags` row with `nfc_tag_sun` side row. Keep that row as the sole counter. Require a new verified enrollment for a generation reset. |
| `shared_sun_claims` | `media_id, enrollment_generation, accepted_counter, key_version, kind, actor_digest, transaction_id, step_id, intent_digest, evidence_digest, expires_at, result` | One claim per media/generation/counter across all kinds. Unique scoped principal/transaction/step. Persist result and exactly one typed detail with the conditional advance. Minimize retention, keep the counter head and spent-proof tombstones. No replay of expired or withdrawn authority. |
| `shared_sun_presentations` | `claim_id, component_id, binding_kind, binding_revision, reader_id, writer_id, writer_generation, verdict_id` | Unique claim and verdict. Require a live component and binding version, matching subject or bearer constraints. |
| `shared_sun_handovers` | `claim_id, reservation_id, assignment_generation, job_id, step_id, lease_version, host_key_ref, redeemed_at?` | Unique claim and job step. Only pre-activation handover. Pin the scoped reservation and claim or station principal. Redeem once. Produces no admission verdict. |
| Correction cases | `profile_corrections`, `profile_correction_evidence`, `profile_correction_reviews` | [Private administrator case](document-check.md). Unique case/attempt/field evidence and case/attempt/reviewer decision. One immutable set per attempt, one final receipt per case. No original document images. |
| Comparison history | `profile_version_grants` | [Opaque field version mapping](operator-history.md). Keep central identifiers and underlying revisions outside tenant access. |
| `personal_certificates` | `user_id, issuer, serial, role, generation, fingerprint, encrypted_chain_ref, valid_until, status` | Unique issuer/serial, indexed expiry. Require certificate-to-key possession evidence. |
| `signing_requests` and `signature_receipts` | Request user, optional tenant purpose, certificate, payload reference, format, digest, challenge, expiry and decision. Receipt references request, signature digest, status evidence and time. | Unique request nonce and one final result per request. No raw document in audit. See [signing](signing.md). |
| `signing_request_proofs` | Request ID, proof role, algorithm, certificate generation, immutable input digest, approval ID, signature reference, status evidence and verification time | Unique request/role/algorithm. Require one approval per private-key operation. A PDF revision and a detached manifest are distinct roles. Finalize only after the required set verifies. |

### Enrollment and staff decisions

The [consent protocol](consent-protocol.md) defines the check, binding, decision and exception tables. Only a protected service may join those tables to Person. The [manager design](on-device-manager.md) reuses existing approvals and staff bindings. Keep help dispatch separate from authority. These are D1 constraints in addition to the generic IDs and timestamps above.

| Proposed table | Constraints and indexes |
| --- | --- |
| `profile_help_links` | FK to the exact help row and scoped desk case. Match org, mode, requester device and session. Add unique composite keys to referenced parents where needed. Unique help reference, unique dispatch hash, stored operation digest and expiry index. Never expose this join on the help feed. |
| `scan_overrides` extension | Widen the existing kind constraint to `act`, `undo` and `profile` in a future rebuild. Retain immutable request, summary and binding hashes, indexes and triggers. Keep `used_scan_id` null for a profile. Existing staff authentication uses `scan_badge_challenges`. No parallel grant table. |
| `profile_review_attempts` and `profile_desk_events` extensions | Bind the visiting override or kiosk staff generation to one staff attempt and purpose. Unique scoped override ID and unique kiosk session plus binding generation for attended reviews. A consumed profile approval links to exactly one desk event or an existing receipt lookup, never both. Require unique event per consuming presentation. |
| `profile_presentations` | New opaque operation reference. One verified read and counter transition per scoped operation. Unique current device, session and operation key. Store a digest, binding and reader epochs, expiry, status, consumed result and authority reference. For staff reviews enforce a unique scoped attempt FK and reserve once at open. The verifier retains cross-tenant replay state. Do not expose counters to tenants. |
| `profile_access_events` extension | Index one-time display consumption separately from private preview. Unique display ID and at most one final reviewer outcome per display. Record approved version references, viewing actor, session, deadline and outcome. Never store personal fields in the receipt. |

Enforce the relationships with composite keys or same-batch checks where source tables lack composite parents. Prevent new writes against closed generations. Expire one-use locators and pending challenges independently of the retention of decision receipts. No private payloads in `scan_help_requests` or `scan_help_notes`.

## Tenant credential records

| Table | Required fields and links | Unique key or lookup |
| --- | --- | --- |
| Existing `passes` extension | `owner_generation INTEGER NOT NULL DEFAULT 1 CHECK (owner_generation > 0)` | Advance on null-safe change of owner or holder email. Independent of credential and [beneficiary generations](pass-sharing.md). Pending transfers block use. |
| `credential_issuers` | `namespace, authority_ref, program_ref, policy_version, state` | Namespace and program. Explicit federation trust per named relying party. |
| `credential_key_refs` | `issuer_id, domain, purpose, algorithm, epoch, custody_ref, public_material_ref?, origin_evidence_ref?, not_before, retires_at, state` | Issuer/domain/purpose/epoch, restricted custody reference, no secret material. For a device key use a per-device domain and proof of origin. No portable device serial. |
| `credential_subjects` | `issuer_id, alias_digest, status, selection_revision` | Issuer/alias. Consent to a second organization yields a different alias. |
| `program_memberships` | `subject_id, issuer_id, product_ref, membership_ref, valid_from, valid_until, status` | Issuer/membership reference. Permit multiple memberships per subject, including the same product. |
| `issued_credentials` | `issuer_id, audience_id, profile, handle_digest, key_ref?, generation, assurance_policy, state, valid_from, valid_until` | Unique issuer/audience/handle/generation. One active generation per handle, optionally retire aliases entirely. Independent key and generation for each dual component. |
| `credential_bindings` | Credential, one target, binding version, validity, creator, target selection revision and state | One open binding per credential in this profile. A subject can have several credentials. Pin pass ownership and holder generation when applicable. |
| `binding_passes` | `binding_id, pass_id → passes, credential_generation, owner_generation, status` | Binding/pass. If using a subset, an empty subset allows nothing. Explicit subscription mode is separate. |
| `tag_record_issues` | `credential_id, assignment_generation, audience_id, handle_digest, serial, signing_key_id, technology, signed_input_digest, job_id, step_id, reservation_at, risk_until, expires_at, status` | FK to credential and key. Unique signing key/handle/serial and job/step. Full SHA-256 of context and body. Index scoped digest and pending, uncertain or abandoned exposure through expiry. |
| `tag_record_entries` | `issue_id, ordinal, catalog_id, unit_id, start_offset, duration` | Unique issue/ordinal (0–7) and issue/unit. Tie every entry to a signed catalog and unit in the same scope. Require one approved roster rule across the image. |
| `tag_record_catalogs` and `tag_record_units` | Catalog issuer, audience, signing epoch, version, digest and immutable product definitions including roster requirement, risk ceiling and time bounds. Units link handle, catalog, alias and right. | Unique epoch/version scoped to issuer and audience. Unique handle/catalog/alias, stable right across refresh. Include complete signed dictionary and revocation watermark in offline snapshot. |
| `service_rights` | `issuer_id, subject_id?, membership_id?, pass_id?, audience_id, purpose, action_id, resource_id, event_id?, product_class, priority, valid_from, valid_until, remaining?, revision, source_version, state` | Unique immutable issuer source and unit reference. Require a subject or pass, with beneficiary checks when both exist. Index by subject, audience, purpose, resource, action, priority, expiry, issued time and ID. Seat, owner and type changes advance source revision. |
| `credential_revocations` | `issuer_id, audience_id, series, ordinal, target_kind, target_digest, generation, effective_at, reason_code` | Unique issuer/audience/series/ordinal. Monotonic distribution and reproducible deltas. Restoration uses an explicit signed superseding state. |
| `credential_jobs` | `operation, target_ref, requester_id, operator_ref?, reader_id?, expected_epoch, lease_version, lease_until?, status, idem, request_hash` | Unique requester/idem and one open job per affected component. In-house and approved bureau station jobs use a restricted issuer scope. |
| `bearer_issues` | `issuer_id, pass_id, order_line_ref, job_id, credential_id?, binding_id?, owner_generation, channel_policy, valid_from, valid_until, state, handed_over_at?` | One open issue per pass and per order unit. Unique job and (credential, binding). Hold from pass creation. Index pass/generation. Activation requires the scoped physical credential and pass-only binding, null owner and holder email, finite interval. Index expiry. Private assignment uses a unique scoped issue reference. |
| `credential_job_steps` | `job_id, ordinal, operation_id, expected_revision?, observed_revision?, expected_digest, desired_digest, observed_digest?, state, receipt_ref?, attempt_count` | Unique job/ordinal and operation ID. Record authenticated completion before the next step. |

A protected private mapping to inventory is sufficient to derive a carrier-level stop. An issuer-facing `credential_bindings` row has no person or common carrier identifier. Do not join through `passes.owner_user_id` to unrelated products simply because the same user also controls a different organization.

### D1 binding example

Each of the four referenced tables needs a matching scoped unique parent index. For a subject binding `selection` is either an expressly authorized subscription or an explicit subset. A service check also proves issuer and audience compatibility, ownership, time and exact credential generation under the grant. A foreign key alone cannot establish those facts.

```sql
CREATE TABLE credential_bindings (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('test','live')),
  credential_id TEXT NOT NULL,
  pass_id TEXT, subject_id TEXT, membership_id TEXT,
  selection TEXT NOT NULL CHECK (selection IN ('single','subset','subscription')),
  version INTEGER NOT NULL CHECK (version > 0),
  target_revision INTEGER NOT NULL CHECK (target_revision >= 0),
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  valid_from INTEGER NOT NULL, valid_until INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','active','suspended','ended')),
  CHECK (valid_until > valid_from),
  CHECK ((pass_id IS NOT NULL) + (subject_id IS NOT NULL)
         + (membership_id IS NOT NULL) = 1),
  CHECK ((subject_id IS NOT NULL) = (selection <> 'single')),
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, credential_id, version),
  FOREIGN KEY (org_id,mode,credential_id) REFERENCES issued_credentials(org_id,mode,id),
  FOREIGN KEY (org_id,mode,pass_id) REFERENCES passes(org_id,mode,id),
  FOREIGN KEY (org_id,mode,subject_id)
    REFERENCES credential_subjects(org_id,mode,id),
  FOREIGN KEY (org_id,mode,membership_id)
    REFERENCES program_memberships(org_id,mode,id)
);
CREATE UNIQUE INDEX binding_open
  ON credential_bindings(org_id,mode,credential_id) WHERE state <> 'ended';
CREATE INDEX binding_pass ON credential_bindings(org_id,mode,pass_id,state);
CREATE INDEX binding_subject ON credential_bindings(org_id,mode,subject_id,state);
CREATE INDEX binding_member ON credential_bindings(org_id,mode,membership_id,state);
```

Stage a replacement in its job. Move the old binding to ended and insert the successor in one guarded commit after required offline closure. A time-expired binding still blocks reassignment until explicitly ended. Do not allow concurrent inserts simply because an expiry timestamp is in the past.

## Readers, allocation and evidence

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `credential_readers` | `origin_kind, installation_ref, public_key_ref, transport, firmware_profile, generation, status, endorsed_caps_digest` | Unique installation/generation. Require one commissioned origin. Deactivation blocks new permits. Keep history after removal of a scanner assignment. |
| `credential_reader_origins` | `reader_id, role, scanner_id?, controller_id?, site_id?, network_id?, station_ref?, started_at, ended_at?` | Exactly one anchor, one open association per reader. Scanner anchor references `scanners`. Require a matching current `scanning_devices(org_id,mode,scanner_id)` during the live grant. Controller, site, transit and issuer or bureau station anchors require separate approved commissions. |
| `credential_reader_policies` | `reader_id, session_id?, audience_id, purpose, version, allow_digest, valid_from, valid_until, signer_ref, state` | Unique reader/session scope/audience/purpose/version, with a separate key for null session. Include policy and reader epochs in the grant. |
| `credential_sites` | `site_ref, authority_key_ref, generation, status, last_checkpoint` | One active writer key per site generation. No two primary writers for the same partition. |
| `credential_snapshots` | `site_or_reader_ref, scope_digest, revision, deny_series, deny_through, issuer_epoch, issued_at, expires_at, manifest_ref, digest` | Unique consumer/scope/revision and index expiry. Separate signed receipt of installation. |
| `right_allocations` | `right_id, writer_kind, writer_ref, partition_ref, generation, issued_units, spent_units, returned_units, valid_from, expires_at, state, close_ref?` | Unique right/partition/generation, one unclosed allocation per right/partition. Reserve the source pool or all applicable allowance parents in the same grant. Nonnegative spent plus returned never exceeds issued. Monetary allocations use their own book. |
| `credential_streams` | `writer_kind, stream_ref, generation, accepted_through, last_digest, status` | Unique writer/stream/generation. One audience counter for service mutations, one allocation counter for purse, separate reader journal series. |
| `credential_transactions` | `reader_id, session_id?, actor_ref, idempotency_key, intent_digest, policy_version, purpose, selection_revision?, binding_id?, authority_ref, generation, result, scan_id? → scans, external_ref?` | Unique actor scope/idempotency key, immutable intent and effect references. Index pending by authority and time. One receipt can have many child effects. |
| `credential_transaction_steps` | `transaction_id, ordinal, kind, principal_ref, method, resource_ref, step_key, revision, request_digest, challenge_digest?, choice_digest?, authorization_ref?, expires_at?, status, result_ref?` | Unique transaction/ordinal and principal/method/resource/step key. One outstanding mutation authorization per transaction, never replaced while uncertain. Store immutable steps for challenge renewal, selection, receipt submission and recovery. |
| `credential_verdict_uses` | `verifier_namespace, verdict_id, transaction_id, step_id, reader_id, writer_id, authority_generation, intent_digest, redeemed_at` | Unique verifier/verdict (include verifier key namespace), transaction/step. Claim with the decision or pending choice. Fence writer before reassignment. Same rule at a local writer with immutable import. |
| `credential_effects` | `transaction_id, ordinal, right_id?, pass_id?, scan_id?, quantity, effect_digest, state` | Unique transaction/ordinal, one child per independent service effect. Two tickets never share one gate. |
| `credential_receipts` | `transaction_id, role, stream_id?, sequence?, effect_digest, proof_ref, verifier_ref, recorded_at, disposition` | Unique semantic role per transaction and one authenticated committed record per stream/sequence. Store alternate evidence and conflicting claims separately. |
| `credential_imports` | `reader_id, reader_generation, seq, envelope_digest, sealed_ref, received_at, decision_at, disposition, receipt_id?` | Unique reader/generation/seq. Distinguish uploaded, verified, posted and acknowledged. Index gaps. |
| `credential_exceptions` | `transaction_id?, stream_id?, incoming_digest, evidence_ref, category, resolution_ref?, status` | Restricted, append original and all incoming conflicting evidence. Replayed conflicts are idempotent. |
| `credential_outbox` | `operation, aggregate_kind, aggregate_id, revision, ordinal, payload_ref, state, next_at, lease_until?, attempts` | Unique operation/aggregate/revision/ordinal. Ready index by state and next time. No RF or processor secret in queue messages. |

On main `0297_scan_device_kinds.sql` defines `scanning_devices.scanner_id` as its primary key. Add scoped unique parent indexes before introducing composite constraints. Keep closed origin history as immutable authority references. Remove or close active joins before deleting a parent. The holder phone is a temporary relay authenticated by a private, expiring claim lease on the job. It never becomes a general scanner or persistent organization reader.

For high-volume delegated histories keep a durable ordered checkpoint and unsettled windows. Retire detailed rows only under an approved retention rule after all importers agree. Preserve compact, authenticated replay barriers for every closed generation. A very old report for a retired stream is reviewed against the archived receipt and never applied as a new live effect.

### D1 receipt example

```sql
CREATE TABLE credential_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('live','test')),
  transaction_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('decision','write','delivery','closure')),
  stream_id TEXT, sequence INTEGER,
  effect_digest BLOB NOT NULL CHECK (length(effect_digest)=32),
  proof_ref TEXT NOT NULL, verifier_ref TEXT NOT NULL,
  created_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN ('verified','posted','disputed')),
  CHECK ((stream_id IS NULL AND sequence IS NULL) OR
         (stream_id IS NOT NULL AND sequence IS NOT NULL AND sequence > 0)),
  UNIQUE (org_id,mode,id),
  UNIQUE (org_id,mode,transaction_id,role),
  UNIQUE (org_id,mode,stream_id,sequence),
  FOREIGN KEY (org_id,mode,transaction_id)
    REFERENCES credential_transactions(org_id,mode,id),
  FOREIGN KEY (org_id,mode,stream_id) REFERENCES credential_streams(org_id,mode,id)
);
CREATE INDEX receipt_disposition
  ON credential_receipts(org_id,mode,disposition,created_at);
```

The stream row includes the generation. Unsequenced decision receipts use nulls. A proof's immutable fields never change on a disposition transition. Keep additional delivery attempts in the observation history. A signed, yet unverified, item belongs in the intake or exception table. Two valid signatures over identical semantics are one effect.

## Ticket, access and transit records

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `event_seats` | `event_id → scan_events, occurrence_ref, section, row_label, seat_label, state` | Unique event/occurrence/section/row/seat. A new performance gets separate inventory. |
| `ticket_reservations` | `event_id, seat_id?, pass_id?, right_id?, order_ref, unit_no, expires_at?, version, state` | Unique order/unit and one open claim per non-null seat. Enforce event match on seat and admission. Never use shared-null uniqueness to count general admission. |
| Scan comparisons | `profile_visit_observations` carries a source kind, nullable `scan_id` and optional child reference alongside the credential transaction path. | Unique scoped source, beneficiary and entry effect. Use separate partial indexes for solo and child cases to avoid nullable-key duplicates. Enforce scoped parent membership for each link. Resolve both with identical permission and freshness checks. |
| Site comparisons | `profile_site_scopes`, `profile_visit_heads`, `profile_visit_observations` | [Baseline and observation keys](operator-history.md), scoped by site, subject, tenant relationship alias and generation, purpose and comparison scope. No cross-location change feed. |
| `admission_scopes` | `event_id?, occurrence_ref?, site_id?, service_ref?, starts_at, ends_at, generation` | Exactly one named event occurrence or non-event service at a site. Unique per natural scope. Check validity and authorized session. |
| `admission_passages` | `scope_id, transaction_id, unit_id, visit_id, effect_id, gate_ref, scan_id?, direction, state, sensor_ref?, observed_at?` | One authorization per effect and direction, one observed use per sensor event. A retained unresolved authorization still reserves capacity. |
| Group admission | `membership_admission_rules`, `membership_allowances`, `allowance_allocations`, `admission_preselections`, `admission_parties`, `admission_units`, `admission_unit_debits`, `admission_visits` and `admission_capacity` | [Party membership invariants and admission units](party-admission.md). Apply equivalent solo controls for enabled scopes. |
| Access model | `access_controllers`, `access_controller_ports`, `access_bindings`, `access_leases`, `access_observations` | [Controller keys, scope and generation rules](access-control.md) |
| Transit model | `transit_networks`, `transit_fare_versions`, `transit_media`, `transit_taps`, `transit_journeys`, `transit_fare_events` | [Network, tariff, media and fare constraints](transit.md) |

## Processor operations in D1

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `payment_merchants` | `provider, account_ref, agreement_version, capabilities_digest, jurisdiction, state` | Verified account ownership. Unique provider/mode/account digest across tenants in this program. |
| `payment_customers` | `merchant_id, subject_id, customer_ref, state` | Unique merchant/customer and merchant/subject. Protect reference. |
| `payment_setups` | `customer_id, merchant_id, checkout_session_ref, setup_intent_ref?, approved_use, terms_digest, expires_at, state` | Unique protected provider/account/mode Session and SetupIntent references. Verify completion before attaching the result. |
| `payment_provider_objects` | `merchant_id, object_kind, object_ref_digest, purpose, owner_ref, verified_at` | Unique processor/account/mode/kind/object across ticket and merchandise flows. One trusted purpose per object. |
| `payment_methods` | `customer_id, merchant_id, method_ref, display_ref, usage, version, state` | Unique merchant/provider-method digest. Composite FK to customer in that merchant. Disable superseded versions. |
| `payment_agreements` | `customer_id, method_id, merchant_id, purpose, currency, revision, terms_ref, proof_ref, cap_minor, period_limit_minor, validity, state` | Match customer/merchant/method. Unique revision, independent cancellation. `payment_preferences` holds one current agreement per customer/purpose/currency. |
| `payment_mandates` | `mandate_id, revision, merchant_id, customer_id, agreement_id, agreement_revision, method_version, initial_provider_ref, purpose, schedule_or_trigger_ref, terms_ref, proof_ref, valid_from, valid_until?, state` | Stable mandate ID with unique revisions and at most one current revision. Composite FK to that merchant's exact customer agreement. Fix original payment or verification evidence, amount formula, currency, frequency, cancellation and notice policy. Preserve retired revisions. |
| `payment_orders` | `merchant_id, customer_id?, seller_order_ref, order_kind, transaction_id?, amount_minor, currency, items_digest, status, captured_minor, refund_pending_minor, refunded_minor` | Unique merchant/order. Unique transaction where present. For `tap`, bind the scoped purchase transaction once at intent creation. For `scheduled`, require a unique occurrence and no scan. Match customer before collection. Require positive amount and cumulative pending plus completed refunds ≤ captured unless separately funded adjustment. |
| `payment_occurrences` | `mandate_id, mandate_revision, occurrence_key, order_id, obligation_id?, due_at, notice_proof_ref?, state` | FK to exact mandate revision. Unique mandate/occurrence key across revisions, unique order and unique non-null obligation. Key by billing period or authorized triggering event. Match merchant, customer, amount, currency and purpose. Index due work by state/time. |
| `payment_approvals` | `order_id, kind, agreement_id?, agreement_revision?, method_version?, occurrence_id?, obligation_id?, proof_ref, policy_version, approval_digest, expires_at` | Immutable per attempt. Bind order digest, customer, authority, time and scope. Unique one-use proof within order. `holder` and `express` require authenticated holder evidence, `checkout` authorizes provider choice, `mandate` requires the exact occurrence, `delayed` requires approved deferred CIT evidence and original obligation. |
| `payment_attempts` | `order_id, attempt_no, approval_id, channel, initiation_kind, checkout_session_ref?, provider_intent_ref?, actual_method_ref?, operation_key, state, capture_before?, decline_notice_ref?, alternate_payment_until?, last_checked_at` | Unique order/attempt, approval, scoped Session, processor intent and operation key. Composite FK to the approval on this order. At most one unresolved attempt per order. No further collection after success. Protect actual method reference, write once on confirmed use. |
| `payment_limits` | `agreement_id, window_start, window_end, reserved_minor, used_minor, version` | One aggregate per fixed window. Rolling rules require an indexed sum over immutable attempt facts plus pending reservations in the same serialized decision. |
| `payment_provider_events` | `merchant_id, provider_event_id, event_kind, object_ref, digest, received_at, state, sealed_ref?` | Unique provider/account/mode/event. Deduplicate semantic effects separately. |
| `payment_refunds` and `payment_disputes` | Order and charge reference, amount, state, evidence reference, external ID, response deadline, previous event | Unique provider/account/mode/object and request key. Statement-level matching through `payment_payout_items` keyed by provider balance transaction. |
| `payment_credit_limits` | `merchant_id, currency, dimension, customer_id?, site_id?, terminal_id?, window_start, window_end, ceiling_minor, reserved_minor, used_minor, revision` | Exactly one matching dimension FK. Separate unique merchant/currency/window start/subject indexes by dimension. Unique id/dimension for child FKs. Terminal references a commissioned reader. Customer limit spans methods and sites. Nonnegative reserved plus used ≤ ceiling. |
| `payment_credit_allocations` | `merchant_id, currency, customer_id, agreement_id, revision, site_id, terminal_id, writer_ref, partition_ref, generation, issued_minor, spent_minor, returned_minor, seq, valid_from, expires_at, close_ref?, state` | Unique merchant/partition/generation and one unclosed generation per partition. Pin the terminal even when a site writes. Match the exact agreement revision. Positive issue, nonnegative spent plus returned ≤ issued. Index writer/generation. |
| `payment_credit_reservations` | `allocation_id → payment_credit_allocations, limit_id → payment_credit_limits, dimension, issued_minor, spent_minor, returned_minor` | Unique allocation/dimension and allocation/limit. Match dimension by composite FK. Require customer, terminal and site rows matching the allocation, currency, merchant and interval. Their amounts each equal the allocation totals. Index limit/allocation. |
| `payment_obligations` | `merchant_id, order_id, agreement_revision, credit_allocation_id, receipt_id, amount_minor, due_at, status, collection_ref?` | One merchant claim per order. No posting of uncollected credit as cash. A new collection requires its own authorization. |

**Offline credit grant.** Give each limit window immutable bounds and prevent overlapping replacements for the same subject. Under one grant reserve the full issue on each of the three limits and verify the three links before activation. Each verified sale moves the same amount from reserved to used on each limit while recording one obligation. Close against the final authenticated sequence. Return only proved unused amounts to the original limits. Retain unclosed reserves and unpaid exposure across window changes when checking new eligibility. Follow [merchant credit](payments.md) for retries and collections.

**Order grant.** For `tap` require the scoped transaction and matching evidence, retaining new challenges under the same transaction. A scheduled order and its occurrence are created together. Match every approval, obligation and occurrence to the same order. Check the remaining unpaid amount even when a customer returns after a decline.

- `linked` requires an exact active agreement revision and method version on the approval. Use `mit` exclusively with `mandate`, validating that occurrence and revision. Use `cit` with `holder`, `express` or `delayed`. Express and deferred CIT evidence require a qualifying tap order.
- `checkout` requires `cit` and a `checkout` approval with no linked method or mandate. An order cannot switch channels until the previous collection is conclusively closed.

Before submission commit the approval, attempt, applicable limit reservation and provider instruction in one grant. Recheck cancellation, due time, required notices and instrument eligibility at dispatch. A transport retry reuses that attempt. A new collection decision needs its own approval. Reserve refund amounts before submission. A failed or unknown reply must pass the [provider's authoritative resolution rules](payments.md) before reallocation. Sale, refund, dispute and settlement observations each have their own durable identity.

## Monetary books at the financial authority

Use one database for a legal program's active book. Require `book_id` on every child and composite foreign keys. Enforce program, mode, legal entity and currency consistency. A participating cross-organization merchant appears by a scoped contract reference on the operator’s book. No general D1 query can post there.

| Record | Key fields and constraints |
| --- | --- |
| `value_books` | Unique operator/program/mode/currency, exponent, region, status, close watermark, signed policy digest. Currency immutable. |
| `value_wallets` | Book, program subject reference, holder proof, status and authorization version. Unique controller reference per wallet. Additional controlled parties in `value_wallet_parties` with role and term. |
| `ledger_accounts` | Book, account ID, owner kind and scoped owner, purpose, fund class, normal side, floor, status, projection version and total debit/credit. Unique book/owner/purpose/class/partition. |
| `ledger_journals` | Book, journal ID, operation, business reference, immutable request digest, original journal ID where applicable, posting date, actor and receipt reference. Unique book/operation/business reference. Preserve the original posting period. |
| `ledger_lines` | Book, journal, ordinal, account, side and positive `amount_minor`. Composite FKs to journal and account. Account/posted sequence index. Per-journal debit sum equals credit sum. |
| `value_lots` and `value_lot_uses` | Source load journal, restriction class, usable amount, expiry policy. Unique journal/line/lot consumption. Track refunds against actual lots. |
| `value_holds` | Wallet, order, amount, reserve journal, due time and terminal journal. Unique order/hold. Capture plus release equals amount at close. |
| `value_allocations` | Wallet, dedicated reserve account, writer kind, credential or site reference, generation, ceiling, last posted counter, posted spend, proved return and state. One active assignment per writer slot. Spend plus return ≤ ceiling. |
| `value_receipts` | Allocation, generation, counter, transaction ID, amount, resulting amount, merchant, effect digest, authorized evidence reference and posting journal. Unique allocation/generation/counter and transaction ID within book. |
| `merchant_settlements` and `settlement_items` | Merchant, close range, currency, gross, fees, reserves, refunds, net, bank instruction ID and status. Globally unique (book, journal, line, split ordinal) across all cutoff dates. Claim each payable component atomically with the instruction. Retries use its ID, reversals use compensating lines. |
| `value_cases` and `ledger_outbox` | Disputes, gaps, hold resolution and loss decisions reference original journals. Each exported posting has a unique destination, business ID and ordinal. |

Representative financial SQL uses PostgreSQL. `ledger_journals` and `ledger_accounts` each provide `UNIQUE(book_id,id)`. Production ownership forbids direct inserts by the application web principal.

```sql
CREATE TABLE ledger_lines (
  book_id uuid NOT NULL,
  journal_id uuid NOT NULL,
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 64),
  account_id uuid NOT NULL,
  side char(1) NOT NULL CHECK (side IN ('D','C')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (book_id,journal_id,ordinal),
  FOREIGN KEY (book_id,journal_id) REFERENCES ledger_journals(book_id,id),
  FOREIGN KEY (book_id,account_id) REFERENCES ledger_accounts(book_id,id)
);
CREATE INDEX ledger_lines_account
  ON ledger_lines(book_id,account_id,journal_id);
```

**Posting boundary.** This row definition cannot enforce a sum across rows. Use a restricted posting procedure plus a deferred constraint check on the journal and lines at commit. Reject a journal with fewer than two lines, missing accounts, mixed books, a nonzero sum, projection overflow or a breached floor. Use wider exact aggregate arithmetic. Serializably claim the unique business reference, compare the immutable digest on replay, validate involved wallets and allocation, lock projections in stable order, append all lines and effects, update totals and insert the outbox. Forbid UPDATE and DELETE of posted journals and lines, including by routine maintenance roles. Privileged correction is a counter-entry with reason and approvers. Rebuild projections from ordered immutable facts and verify a zero trial balance before reopening after restore.

All referenced but externally owned IDs are opaque and authenticated through a service receipt. A projection in another store can be temporarily behind. Missing receipts, lost acknowledgements or unverified external IDs cannot create a new spendable balance. The [USD example](stored-value.md) is the minimum acceptance fixture.
