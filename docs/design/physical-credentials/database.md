# Records, constraints and transaction boundaries

**Design only.** Existing business tables and authority grants stay in D1. Add the following logical tables in separately owned future migrations. The detailed SQL excerpts are illustrative fragments, unsuitable for direct deployment. They omit coordinated trigger inventories, grants, retention and backfill. A financial subledger has a separate owner and does not use a foreign key across stores.

## Storage conventions

- Unless explicitly private, each new D1 table has `id TEXT PRIMARY KEY` (UUIDv7), `org_id TEXT NOT NULL REFERENCES orgs(id)`, `mode TEXT CHECK(mode IN ('test','live')) NOT NULL`, `created_at INTEGER NOT NULL` in Unix ms and a unique parent key `(org_id,mode,id)`. A reference named in the tables below denotes a foreign key. Carry that scope through every child and index the child-side columns. For an existing parent with no matching scoped key, add a compatible unique index or an explicit guarded parent check before writing. Never accept tenant or mode from the request body as authority.
- Prefix every unique business key and access index below by `(org_id,mode)` unless a private or global boundary is specified. A “live” uniqueness condition includes unresolved reservations and suspension where a replacement might otherwise overlap. Enforce with partial indexes and state predicates. Use integer amounts and counts, positive generations, half-open time ranges `[from,until)` and fixed enums. Use byte strings for machine digests and bounded encrypted references for sensitive material.
- A mutable security-sensitive record has a trigger-maintained epoch for the specific dependency, plus separate lifecycle and key generations. A version number chosen by an API client is never authority. Changes that return to an old value still advance the epoch. For historical and financial data use restricted deletion, explicit retention and immutable compensating events. Do not inherit cascade deletion from a pass or organization.
- Private tables carry `id`, mode, timestamps and their indicated keys. Enforce mode in their foreign keys to mode-bearing records. References to existing global users are single-column FKs to `users(id)`, which has no mode. Never transfer permissions across modes through that link. Put private joins behind a dedicated principal, table restrictions and projection DTOs. No tenant read can follow a key from one issuer to another. Use scoped aliases at service boundaries even when internal IDs exist.

## Private recovery, carrier and certificate tables

| Table | Required fields and links | Identity or invariant |
| --- | --- | --- |
| `people` | `status, recovery_policy, proofing_ref?, recovery_epoch` | Private per mode. No mandatory email or name. |
| `person_accounts` | `person_id → people, user_id → users, verified_at, ended_at?, evidence_ref` | One active person per user and mode, several accounts per person with independent evidence |
| `subject_links` | `person_id, org_id, subject_id → credential_subjects, consent_id, ended_at?` | One active recovery link for an issuer subject. Guardian authority uses a distinct delegation. |
| `identity_claims` | `person_id, issuer_ref, kind, encrypted_value_ref, proof_ref, assurance, verified_at, valid_until, status, version` | Unique person/issuer/kind/version. Index status and expiry. Preserve assertion provenance. |
| `disclosure_consents` | `person_id, issuer_ref, audience_ref, purpose, fields_digest, terms_digest, granted_at, expires_at, withdrawn_at?` | Immutable terms per revision, one effective revision per scope. Published claim references the correct revision. |
| `person_delegations` | `person_id, delegate_user_id, resource_ref, actions, valid_from, valid_until, revoked_at?` | Parent or guardian powers require explicit resource and allowed acts. |
| `carrier_lots` | `supplier_ref, order_ref, sku, mask, os_build, route_profile, manifest_digest, acceptance_state` | Unique supplier/order/lot digest. Approved configuration required. |
| `carriers` | `lot_id, inventory_ref, profile, custody_state, generation, suspended_at?, retired_at?` | Unique inventory reference per mode. Restricted fulfillment lookup. |
| `carrier_environments` | `carrier_id, slot, system, route_profile, manifest_ref, key_ref, generation, state, measured_free_bytes` | Unique carrier/slot and verified component enrollment reference. No dual credential by serial inference. |
| `carrier_assignments` | `carrier_id, person_id?, loan_ref?, starts_at, ends_at?, returned_at?, authority_generation` | One open custody episode per carrier. Require a person or accountable loan. Check temporal overlap and loan bounds. |
| `credential_components` | `environment_id, org_id, credential_id → credentials, assignment_id, generation, state` | One active component per physical credential. Prove same carrier and mode for environment and assignment. Per-environment fan-out index for loss. Digital delivery stays in provider records. A separately provisioned digital key has its own credential and key origin. |
| `personal_certificates` | `user_id, issuer, serial, role, generation, fingerprint, encrypted_chain_ref, valid_until, status` | Unique issuer/serial, indexed expiry. Require certificate-to-key possession evidence. |
| `signing_requests` and `signature_receipts` | Request user, optional tenant purpose, certificate, payload reference, format, digest, challenge, expiry and decision. Receipt references request, signature digest, status evidence and time. | Unique request nonce and one final result per request. No raw document in audit. See [signing](signing.md). |
| `signing_request_proofs` | Request ID, proof role, algorithm, certificate generation, immutable input digest, approval ID, signature reference, status evidence and verification time | Unique request/role/algorithm. Require one approval per private-key operation. A PDF revision and a detached manifest are distinct roles. Finalize only after the required set verifies. |

## Tenant credential records

| Table | Required fields and links | Unique key or lookup |
| --- | --- | --- |
| `credential_issuers` | `namespace, authority_ref, program_ref, policy_version, state` | Namespace and program. Explicit federation trust per named relying party. |
| `credential_key_refs` | `issuer_id, domain, purpose, algorithm, epoch, custody_ref, public_material_ref?, origin_evidence_ref?, not_before, retires_at, state` | Issuer/domain/purpose/epoch, restricted custody reference, no secret material. For a device key use a per-device domain and proof of origin. No portable device serial. |
| `credential_subjects` | `issuer_id, alias_digest, status, selection_revision` | Issuer/alias. Consent to a second organization yields a different alias. |
| `program_memberships` | `subject_id, issuer_id, product_ref, membership_ref, valid_from, valid_until, status` | Issuer/membership reference. Permit multiple memberships per subject, including the same product. |
| `credentials` | `issuer_id, audience_id, profile, handle_digest, key_ref?, generation, assurance_policy, state, valid_from, valid_until` | Unique issuer/audience/handle/generation. One active generation per handle, optionally retire aliases entirely. Independent key and generation for each dual component. |
| `credential_bindings` | Credential, one target, binding version, validity, creator, target selection revision and state | One open binding per credential in this profile. A subject can have several credentials. Pin pass ownership and holder generation when applicable. |
| `binding_passes` | `binding_id, pass_id → passes, credential_generation, owner_generation, status` | Binding/pass. If using a subset, an empty subset allows nothing. Explicit subscription mode is separate. |
| `service_rights` | `issuer_id, subject_id?, membership_id?, pass_id?, audience_id, purpose, action_id, resource_id, event_id?, product_class, priority, valid_from, valid_until, remaining?, revision, source_version, state` | Unique immutable issuer source and unit reference. Require a subject or pass, with beneficiary checks when both exist. Index by subject, audience, purpose, resource, action, priority, expiry, issued time and ID. Seat, owner and type changes advance source revision. |
| `credential_revocations` | `issuer_id, audience_id, series, ordinal, target_kind, target_digest, generation, effective_at, reason_code` | Unique issuer/audience/series/ordinal. Monotonic distribution and reproducible deltas. Restoration uses an explicit signed superseding state. |
| `credential_jobs` | `operation, target_ref, requester_id, operator_ref?, reader_id?, expected_epoch, lease_version, lease_until?, status, idem, request_hash` | Unique requester/idem and one open job per affected component. Bureau jobs use a restricted issuer scope. |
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
  FOREIGN KEY (org_id,mode,credential_id) REFERENCES credentials(org_id,mode,id),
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
| `credential_reader_origins` | `reader_id, role, scanner_id?, controller_id?, site_id?, network_id?, bureau_ref?, started_at, ended_at?` | Exactly one anchor, one open association per reader. Scanner anchor references `scanners`. Require a matching current `scanning_devices(org_id,mode,scanner_id)` during the live grant. Controller, site, transit and bureau anchors require separate approved commissions. |
| `credential_reader_policies` | `reader_id, session_id?, audience_id, purpose, version, allow_digest, valid_from, valid_until, signer_ref, state` | Unique reader/session scope/audience/purpose/version, with a separate key for null session. Include policy and reader epochs in the grant. |
| `credential_sites` | `site_ref, authority_key_ref, generation, status, last_checkpoint` | One active writer key per site generation. No two primary writers for the same partition. |
| `credential_snapshots` | `site_or_reader_ref, scope_digest, revision, deny_series, deny_through, issuer_epoch, issued_at, expires_at, manifest_ref, digest` | Unique consumer/scope/revision and index expiry. Separate signed receipt of installation. |
| `right_allocations` | `right_id, writer_kind, writer_ref, partition_ref, generation, issued_units, spent_units, returned_units, valid_from, expires_at, state, close_ref?` | Unique right/partition/generation, unclosed partition unique. Debit allocable pool in same grant. Spent plus returned never exceeds issued. Monetary allocations use their own book. |
| `credential_streams` | `writer_kind, stream_ref, generation, accepted_through, last_digest, status` | Unique writer/stream/generation. One audience counter for service mutations, one allocation counter for purse, separate reader journal series. |
| `credential_transactions` | `reader_id, session_id?, actor_ref, idempotency_key, intent_digest, policy_version, purpose, selection_revision?, binding_id?, authority_ref, generation, result, scan_id? → scans, external_ref?` | Unique actor scope/idempotency key, immutable intent and effect references. Index pending by authority and time. One receipt can have many child effects. |
| `credential_transaction_steps` | `transaction_id, ordinal, kind, principal_ref, method, resource_ref, step_key, revision, request_digest, challenge_digest?, choice_digest?, authorization_ref?, expires_at?, status, result_ref?` | Unique transaction/ordinal and principal/method/resource/step key. One outstanding mutation authorization per transaction, never replaced while uncertain. Store immutable steps for challenge renewal, selection, receipt submission and recovery. |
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
| `admission_passages` | `transaction_id, effect_id, event_id, gate_ref, scan_id?, direction, state, sensor_ref?, observed_at?` | One authorization per effect and direction, one observed use per sensor event. A retained unresolved authorization still reserves capacity. |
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
| `payment_orders` | `merchant_id, seller_order_ref, transaction_id?, amount_minor, currency, items_digest, confirmation_ref?, status, captured_minor, refund_pending_minor, refunded_minor` | Unique merchant/order. Bind the scoped transaction FK once at intent creation and attach a confirmation reference once at approval. Preserve new challenges under that transaction. Require both before provider submission. Require positive amount, and cumulative pending plus completed refunds ≤ captured unless separately funded adjustment. |
| `payment_attempts` | `order_id, agreement_id, agreement_revision, attempt_no, approval_digest, initiation_kind, checkout_session_ref?, provider_intent_ref?, operation_key, state, capture_before?, last_checked_at` | Unique order/attempt, scoped processor intent and stable operation key. At most one unresolved attempt per order. No further collection after success. |
| `payment_limits` | `agreement_id, window_start, window_end, reserved_minor, used_minor, version` | One aggregate per fixed window. Rolling rules require an indexed sum over immutable attempt facts plus pending reservations in the same serialized decision. |
| `payment_provider_events` | `merchant_id, provider_event_id, event_kind, object_ref, digest, received_at, state, sealed_ref?` | Unique provider/account/mode/event. Deduplicate semantic effects separately. |
| `payment_refunds` and `payment_disputes` | Order and charge reference, amount, state, evidence reference, external ID, response deadline, previous event | Unique provider/account/mode/object and request key. Statement-level matching through `payment_payout_items` keyed by provider balance transaction. |
| `payment_credit_allocations` | `merchant_id, customer_id, agreement_id, revision, site_id, terminal_id?, writer_ref, parent_id?, generation, ceiling_minor, issued_minor, spent_minor, exposure_minor, seq, expires_at, close_ref?, state` | Unique writer/generation and one active slice per partition. Reserve disjoint customer, terminal and site caps before release. Enforce outstanding reservations plus spend within each ceiling. No reuse of unclosed exposure. |
| `payment_obligations` | `merchant_id, order_id, agreement_revision, credit_allocation_id, receipt_id, amount_minor, due_at, status, collection_ref?` | One merchant claim per order. No posting of uncollected credit as cash. A new collection requires its own authorization. |

Update local payment state and enqueue a provider instruction in the same grant. Reserve refund amounts before submission. A failed or unknown reply must pass the provider's authoritative resolution rules before reallocation. Sale, refund, dispute and settlement observations each have their own durable identity.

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
