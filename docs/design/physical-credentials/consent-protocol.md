# Consent, desk decisions and admission authority

**Proposed contract for the [customer screens](customer-consent.md) and [private staff actions](staff-exceptions.md).** Consent permits a specific disclosure. The program defines required checks. The admission authority decides entry. Each has its own decision and receipt. An admission failure cannot undo information already seen.

## A normal tap and a protected tap

A program with no personal check takes the existing path. For a required check, read the effective authorization with the candidate and binding, at the same consistency boundary. A valid, pre-existing decision adds no prompt or extra network hop on the normal path. Branch to an interaction only if needed. Do not add a consent web service dependency to every tap.

```mermaid
sequenceDiagram
  participant S as Scanner or Lobby
  participant W as Scan service
  participant P as Person service
  participant H as Holder
  participant D as Private desk
  S->>W: Present for one purpose
  W->>W: Verify once, select beneficiary and check
  W->>P: Evaluate current scope at the writer
  alt Existing right or permitted exception
    P-->>W: Scoped decision reference
  else Required check declined
    W-->>S: Please see the desk
    D->>W: Re-present at the paired desk
    W-->>D: Authorized choices only
    D->>P: Enter on card, reset or skip
    P-->>W: New revision or fresh question
  else New request
    W-->>S: Purpose, field labels and duration
    S->>P: Customer intent on this interaction
    H->>P: Independent holder decision on exact terms
    P-->>W: Effective decision or desk
  end
  opt All checks satisfied and evidence fresh
    W->>W: Guarded admission with current epochs
    W-->>S: One result
  end
```

A fresh question after reset re-enters the new-request branch. A referral ends the public interaction. An authorized desk operator or [manager at the original device](on-device-manager.md) gets an independent attempt against the same subject and stable check. Do not keep a radio connection, database lock or capacity reservation open during review. Recompute eligibility and remaining places before recording an action.

### When to open the question

Take `required` and `askAt` from the [pinned pass policy](pass-sharing.md). Only required checks enter the diagram. A pending `when_added` check can be completed at first use. A `first_scan` check can be completed early on the customer’s initiative. Neither transition creates another request. For optional checks never return `desk`, `wait` or a continuation to the admission client. A rejected or missing optional decision suppresses the extra use only. The [customer-initiated receipt](customer-consent.md) is a separate interaction after success.

Apply the automatic prompt limit across channels. A user can return to an unanswered question inside My passes. A customer who deliberately changes an optional refusal starts a new, independently verified private decision showing the previous refusal. Resolve that specific suppression record only in the successful replacement transaction. Keep the receipt. No issuer, staff member, release or unsolicited notification can perform this action. A refusal of a required check still needs the [desk process](staff-exceptions.md).

### Stable check identity and precedence

Apply the following state machine to a check required by the service. Omit declined optional fields and continue without them. Never divert an admission over an optional question, present the same question again, or combine an optional use with the required field set. A desk referral signals an unresolved required check only.

The policy registry assigns a stable family to an issuer, actual data recipient, purpose and use. For positive decisions pin the [issued pass](pass-sharing.md), its beneficiary relationship generation, policy version and permitted presentation channels. Never use the program, tag or template as a wildcard. Private suppression covers the same recipient, subject and check family across cards and equivalent channels. It can suppress duplicate demands for the identical use across a reissued pass. It can never grant, deny an unrelated use or identify another pass to staff. Never key a refusal solely by a random request ID, reader, site or schema version. Keep a continuity mapping when a membership renews or aliases rotate. Prevent a new issuer-configured label from defeating the mapping. On uncertain continuity with a previously declined check, refer to staff.

1. Authenticate device, actor, session, site and mode. Resolve and select the issued pass before asking. Verify the evidence, presentation authority and assignment where applicable. For a bearer, borrower, gifted ticket, guardian or group resolve the actual authorized subject first. No account link means no Person lookup. A gate that does not require this check does not query its state.
2. Reject stale policy, invalid pass or binding, unproven presenter where proof is required, program closure, suspensions and non-waivable restrictions. A refusal without holder proof may stop a visit and mark the specific presentation for **staff review**. It cannot invalidate other effective grants or extend to siblings. Consult the same short hold on every surface, including the account, before asking again. A tap cannot renew its deadline. Rate-limit repeat holds and let staff resolve abuse. Do not describe this as “you declined” without proof. On a stop, atomically close all pending attempts for the same presentation, including a private link already opened on a phone. Bump the interaction revision before releasing the UI. Reject a late acceptance for that revision, even from the account. Preserve independent grants and other cards. If an approval committed first, cancel this terminal attempt and deny further display on it. Only a beneficiary or a delegate with withdrawal rights may withdraw a previously effective grant. Never offer the question again in the same visit.
3. For the current check evaluate an unexpired **skip** for that pass and beneficiary first, then an exact matching card-only set. Both return only a local decision or separately authorized staff view. Never invoke the central field resolver in either branch. If a local alternative fails its proof requirement, refer to staff. Disallow simultaneous overlapping exceptions in the effective state.
4. Use a valid, authenticated current grant only if it covers the exact issued pass, beneficiary, requested output set, audience, terms, presentation and current evidence. A decline on a new expansion blocks that request. Never construct the expanded answer from older grants. A still-valid grant for its narrower use remains under its original limits. Declining a renewal cannot extend an expiring grant.
5. A matching decline or withdrawn check with no covering right returns **desk**, except for the single staff-issued reset invitation on its bound presentation. No background push, alternate reader, counter change or API-key request may reopen it. If there is no prior decision, prepare the eligible request. Reuse the active attempt for retries. A customer who wants to stop can always do so.
6. Respect the proof and staff-view requirements for the chosen branch. If a human must compare a portrait or review a one-time claim, a named authorized viewer redeems it and records an independent outcome before commit. An unstaffed kiosk waits for that outcome or routes to the desk. A fully automatic eligibility result is a different output and cannot secretly give staff a field view.

One revoked or out-of-date input invalidates any unconsumed check result. The decision carries the selected pass set and beneficiary generations. A different ticket, new total or another party member triggers fresh evaluation of affected checks. A member's grant never covers a guest by proximity. See [group entry](party-admission.md).

## State and timing

```mermaid
stateDiagram-v2
  [*] --> Checking
  Checking --> Ready: covered
  Checking --> Pending: new request
  Checking --> Desk: prior refusal
  Pending --> Confirm: shared screen
  Confirm --> Granted: holder proof
  Pending --> Granted: private approval
  Pending --> Desk: decline
  Confirm --> Desk: refusal
  Desk --> Local: card only
  Desk --> Waived: permitted skip
  Desk --> Pending: reset once
```

Return from Granted, Local or Waived to Checking. Revalidate before returning Ready. Cancel or time out a pending or unconfirmed request into Closed. After commit or expiry the attempt is closed.

“Ready” is a candidate result. No persistent admission is implied. Cancellation closes an attempt. Previous suppression and already issued receipts survive. Record a positive decision only at the writer. Back, hide, network loss and unverified Accept are never consent.

Proposed starting limits, subject to operational and accessibility review:

| Object | Limit and recovery |
| --- | --- |
| Shared-device interaction | 90 s idle, prompt 20 s before expiry, allow at least ten reading extensions. Rotate the continuation token and keep just the summary. Re-authenticate independently when needed. |
| Private handoff | One random, hashed locator, single redemption to the exact signed-in beneficiary, five minutes. Delegates use their own inbox. No fields in URL, QR, analytics, referrer, crash report or page title. Use a private POST exchange after sign-in. |
| Supervised terminal delegation | One approved request, terminal key, screen session, beneficiary, selected outputs and transaction. At most two minutes after the holder's own authorization. Revoke on exit or change. Never delegate broad profile access. |
| Reset invitation | Current case and verified presentation, one authorized attempt initiated within five minutes. A claim before the deadline can continue through accessible review. Loss of that bound visit closes it. Reopening requires staff. |
| Short display or result | One redemption for a one-time view. Maximum 15 s for staff display, subject to the shorter existing cap. Acknowledgment identifies the same view, with no additional data. A fresh check can require a new presentation. |
| Unauthenticated refusal | Terminal immediately stops. Hold that assignment and check for attended review for up to 15 minutes, no global write to the customer's decision history. A later verified refusal moves to the durable state. |
| Verified refusal | Persist the minimum suppression key for the active relationship and its permitted continuity period. A receipt's display expiry does not erase suppression. If retention prohibits continuation, require a fresh attended enrollment. |
| Local and skip | Server-derived end no later than enrollment end, authority expiry and policy maximum. For a card-only record also bound by custody. Require an explicit upper limit even for evergreen memberships. |

A private reviewed request pins the terms and values. A release observes the same facts or requires a new review. When editing an ongoing shared field, the subscription may follow new versions only where the terms say so. Do not invalidate unrelated decisions when a new phone number or portrait is added.

## Data model and single writer

Use the existing [proposed Person tables](person-profile.md), [carrier assignments and bindings](database.md) in the same D1 database. `profile_requests` is the immutable request snapshot. `disclosure_consents` contains affirmative grants only. `profile_access_events` records each actual display or delivery. These additions hold the customer's decision and the staff resolution separately.

| Proposed record | Key and invariant |
| --- | --- |
| `profile_check_policies` | Tenant, mode, issuer, purpose family, version, purpose, audience, program, disclosure terms digest, permitted outputs, allowed `required` and `askAt` settings, minimum proofs, allowed alternatives and hard end. Immutable versions, unique family/version. Effective time index. |
| `profile_checks` | Restricted mapping of organization, mode, recipient, subject link and family for refusal suppression. Unique active check per stable scope. Current revision and refusal reference. Archive mapping for lawful rotation. No cross-tenant search. |
| `profile_check_scopes` | Pin the check, exact pass, beneficiary relationship, policy version and action. Unique base row for `kind=pass`. Store the current request reference, revision, trigger time and first qualifying operation on that row. Set each first occurrence once under comparison and swap. A `card` row additionally pins the assignment and binding versions. A `digital` row binds a channel and credential version. Use partial unique keys per kind. No cross-pass authorization. |
| `profile_review_attempts` | Purpose (customer decision, staff review or receipt only), check scope, selected presentation if required, request, transaction, actor and device generation, attempt epoch, evidence handle, reset revision if present, nonce hash, lease and state. A staff attempt pins the current case revision and one authority. A receipt attempt pins the operation. Single use within that purpose. Index open attempts by check, device and expiry. |
| `profile_decisions` | Append-only holder decision or withdrawal with grant reference if applicable, exact snapshot digest, request ID, method, proof reference, time, revision and consent notice version. One final choice per attempt. Advance approvals pin field revisions and a future-use condition. Bind at most once through `profile_decision_uses`. Store receipts without field values. |
| `profile_review_holds` | Unique current presentation scope, beneficiary generation, check family, issued pass, org and mode. First stop time, immutable deadline at most 15 minutes later and resolution. Use one conditional insert with no deadline extension or account decision. |
| `profile_desk_cases` | Tenant-local case with opaque scoped check, relationship generation, channel and matching card assignment or digital presentation alias, required outputs, state, reason code and revision. One open case per scope. Staff permissions filter this object. |
| `card_local_fields` | Encrypted small output set bound to exactly one active scope, typed local provenance, policy end and erasure deadline. Excludes proof images and profile versions. One live set per scope. |
| `profile_check_exceptions` | Subject, issued pass, relationship and generation, check family, policy version, staff decision, start and expiry. Unique effective skip for that scope. No assignment restriction for a person skip. |
| `profile_desk_events` | Immutable, named staff action, case and revision, reason code, target scope, expiry, operation and actor references. No contact values. A reset links to the successor attempt. |
| `profile_gate_results` | One-use, short-lived authorization for a named transaction after any required review. Bind policy and decision versions, scope, role and source epochs, outcome and consumed marker. No reusable admission bearer token. |

For tenant records use UUIDv7 text, integer milliseconds, `(org_id, mode, id)` parent uniqueness, scoped foreign keys and index prefixes per the database chapter. Store cross-scope mapping keys only behind private services. A card scope in `profile_check_scopes` resolves private `carrier_assignments.id` to a local alias and credential binding. For digital presentation use a verified pass channel. A private pass review can use the base scope without a card. A manual record always requires a card scope. Enforce one beneficiary and generation using composite FKs, parent status and an authority recheck. Never accept an organization-provided global person or assignment ID.
Illustrative constraints for one card-specific alternative. This is a model fragment. The parent scope has unique `(org_id,mode,id,kind)` and pins a pass, beneficiary generation, immutable binding and assignment generation. Do not reuse that scope after rotation.

```sql
CREATE TABLE card_local_fields (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('live','test')),
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'card'),
  desk_event_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  ciphertext BLOB,
  key_ref TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed_at INTEGER,
  erase_at INTEGER NOT NULL,
  CHECK (created_at < expires_at AND expires_at <= erase_at),
  CHECK ((ciphertext IS NULL) = (key_ref IS NULL)),
  CHECK (closed_at IS NOT NULL OR ciphertext IS NOT NULL),
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, scope_id, revision),
  FOREIGN KEY (org_id,mode,scope_id,kind)
    REFERENCES profile_check_scopes(org_id,mode,id,kind),
  FOREIGN KEY (org_id,mode,desk_event_id,scope_id)
    REFERENCES profile_desk_events(org_id,mode,id,scope_id)
);
CREATE UNIQUE INDEX one_open_card_set
  ON card_local_fields(org_id,mode,scope_id) WHERE closed_at IS NULL;
CREATE INDEX erasure_due
  ON card_local_fields(org_id,mode,erase_at) WHERE ciphertext IS NOT NULL;
```

The event parent requires the matching composite unique key and an authorized `card_only` event. Close any previous row in the same grant. Read only the exact live scope and test `expires_at > now` even if cleanup lags. Expired and closed are different. Never use a time-dependent partial index. Seal the payload with the existing envelope encryption port and bind organization, mode, assignment scope, field definitions and revision. The desk receipt contains only the event reference.

**Commit sequence.** Use `src/worker/platform/authority.ts:grant`, the actor and resource checks in `scan/scan-write-grant.ts:scanWriteGrant`, `platform/authority-checks.ts:exactlyOne` and the existing granted audit path. Each decision claims one idempotency key with request digest, pins the current check revision, applies its state change, cancels conflicting attempts, advances epochs, writes the receipt and schedules any invalidation in a single checked D1 batch. Count a zero-row precondition as a failed grant before any unfenced effect. A successful no-op SQL statement by itself would not abort the batch. Re-read live state on conflict.

Consult the primary for protected decisions and fresh reads. If using D1 sessions, start with `first-primary` and recheck at commit. [D1 batch and sessions](https://developers.cloudflare.com/d1/worker-api/d1-database/) describe the transaction and ordering guarantees. No D1 transaction spans a physical card, a browser, R2, a venue writer or an external system. Do not hold a write open while waiting for the user. A committed denial must fence every subsequent read, including old photo references. Use the [existing history access checks](operator-history.md) for previous portraits.

### One physical presentation

Today `src/worker/modules/scan/act.ts:act` attaches the verified SUN read to a claim. `act-claim-grant.ts:claimGrant` and `sunSeenOnGrant` use `nfc/repo-sun.ts:sunFreshCheck` and `consumeSun`. For an action needing preflight, move that same freshness check and counter advance into the single writer's batch creating the proof reservation. Require current owner, binding, audience, device, session, action and epochs. Store only an opaque, expiring presentation reference alongside the operation key and counter. This batch gives no admission. Only the first fresh, verified read can win. Malformed or unauthenticated input never advances the tag counter.

An idempotent retry returns the same status. An unrelated actor cannot replay the URL. Burn the reference on abandonment, cancellation, failed presenter proof, timeout or supersession. Never roll back the counter. Redeem a live reference once inside the guarded action or require a fresh tap. Never pass a consumed SUN URL back through `resolve-tag.ts:actTag` or use a general follow-up window as authorization. No reservation is needed on the ordinary one-step route.

For Arc's one-time human review, the staff viewing session is independent of the customer terminal. It can be a private desk display, or a newly authenticated staff view on the same paired handheld after the customer UI closes. Approval for a manager to review the case confers no viewing right. If no authorized viewer is available, keep the attempt pending until expiry or route it to the desk.

## Wire contract

Illustrative Zod contracts under `src/shared/contracts/{profile-sharing,scan-profile-checks}.ts`. Use a separate typed union per audience, a server-defined allowlist per purpose and existing UUIDv7 scan keys. `termsDigest` identifies the public terms only. It covers the displayed pass label, recipient, purpose, outputs, retention, rights, language, duration, channel limits and policy revision in a versioned canonical encoding. The private server record indexed by `attemptId` separately pins the issued pass, policy, active relationship generation, beneficiary, any specific assignments, actual values and versions, proof, evaluation date and time zone, and the authorized viewer. Do not give a shared device a digest over guessable private values. Neither handle is authorization.

```ts
// Named issuer only. Resolve the policy and beneficiary under the authenticated tenant.
const PassRequestTarget = z.strictObject({
  kind: z.literal('pass'), passId: IdSchema,
  policyId: IdSchema, policyVersion: z.number().int().positive(),
  subjectId: IdSchema, relationshipId: IdSchema,
  relationshipGeneration: z.number().int().positive(),
})
const PreferredCard = z.strictObject({ assignmentId: IdSchema })
// Shared view. No pass ID, holder, card hint, assignment or beneficiary reference.
const Summary = z.strictObject({
  attemptId: IdSchema,
  termsDigest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  passLabel: PlainLineSchema(64), recipient: PlainLineSchema(80),
  purpose: z.literal('day_pass_eligibility'),
  required: z.literal(true), askAt: z.enum(['when_added','first_scan']),
  outputs: z.tuple([z.literal('full_name'), z.literal('age_range'), z.literal('city')]),
  use: z.literal('once'),
  expiresAt: TimestampSchema,
})
const PresentationStep = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('review'), request: Summary }),
  z.strictObject({ step: z.literal('wait'), attemptId: IdSchema }),
  z.strictObject({ step: z.literal('desk'), dispatchRef: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }),
  z.strictObject({ step: z.literal('retap') }),
  z.strictObject({ step: z.literal('continue'), continuation: IdSchema }),
])
const SharedDecision = z.strictObject({
  attemptId: IdSchema, termsDigest: Summary.shape.termsDigest,
  decision: z.enum(['accept','decline']), idempotencyKey: UuidV7Schema,
})
const PrivateWithdrawal = z.strictObject({
  decision: z.literal('withdraw'), decisionRevision: z.number().int().positive(),
})
const ReceiptOffer = Summary.extend({
  purpose: z.literal('visit_receipt'), required: z.literal(false),
  askAt: z.literal('first_scan'), outputs: z.tuple([z.literal('email')]),
})
// Staff-only reference after returning to a signed-in scanner.
const StaffReview = z.strictObject({
  step: z.literal('staff_review'), attemptId: IdSchema, expiresAt: TimestampSchema,
})
// The existing scan-base.ts schema permits only { overrideId }.
const AssistedOpen = z.strictObject({
  attemptId: IdSchema, approval: ScanOverrideApprovalSchema,
  evidence: CustomerPresentationSchema, idempotencyKey: UuidV7Schema,
})
const DeskReceipt = z.strictObject({
  receiptFor: UuidV7Schema, idempotencyKey: UuidV7Schema,
})
const AssistedReceipt = DeskReceipt.extend({ approval: ScanOverrideApprovalSchema })
const DeskChoice = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('card_only'),
    fullName: PlainLineSchema(120),
    ageRange: z.enum(['under_18','18_24','25_34','35_44','45_54','55_64','65_plus']),
    city: PlainLineSchema(96),
  }),
  z.strictObject({ action: z.literal('reset'), reason: z.literal('reconsider') }),
  z.strictObject({ action: z.literal('skip'), reason: z.literal('checked_in_person') }),
])
const DeskCommit = z.strictObject({
  caseId: IdSchema, expectedRevision: z.number().int().positive(),
  presentationId: IdSchema, choice: DeskChoice, idempotencyKey: UuidV7Schema,
})
```

Version 2 may include `dispatchRef` on any eligible assisted referral. It is an opaque random 256-bit locator (canonical unpadded base64url), minted at referral before the public wipe, never rendered. The paired help controller alone can exchange it once for dispatch within 90 s on this live device and interaction. Store a hash, bind the server-side case and invalidate on Done, true home, expiry or device change. The referral-to-Help transition clears the public view and transfers the isolated lease to Help without going through home. Retain only the call ID after exchange. An idempotent retry by the same requester returns the original call. If absent, retain ordinary help and use fresh manager authentication and customer presentation at the device. Do not expose this field to unversioned clients.

**Staff continuation.** Only the authenticated, staff-facing response to `POST /scan/profile-checks` in explicit assistance mode may return `StaffReview`. Scope it to the just-ended referral on that paired staff session or a fresh, qualified presentation after an interruption. Derive the case server-side. Never promote the closed customer decision attempt or the call locator. No staff attempt ID travels in a guest response, push, staff message, deep link or QR code. Bind the [existing manager override](on-device-manager.md) to this attempt before `AssistedOpen`. Its `approval` uses `scan-base.ts:ScanOverrideApprovalSchema` only. The server checks its purpose, actor and exact scope. A PIN string, manager code, kiosk grant and caller-supplied staff ID all fail validation.

`CustomerPresentationSchema` denotes the proposed purpose-bound variant of the existing qualified scan read. Permit physical or qualifying digital evidence. For digital-only recovery a paired, private desk may instead redeem a one-use handoff approved by the signed-in beneficiary for this pass, check, device and staff visit. Require fresh proof and a matching one-time challenge under the existing handoff rules. Neither alternative permits `card_only`. Reuse the [current reader evidence](reader-architecture.md) including trusted channel, device and read ID where required. Do not accept arbitrary profile, bearer or pass IDs. For open by an already-authorized desk employee or newly signed-in kiosk manager use a separate strict `{evidence,idempotencyKey}` body and derive the case and staff binding at that read. Both disallow `approval`. The same server service issues `presentationId`. No previous guest evidence or selected display row can substitute for the new read.

Compose `PassRequestTarget` with an approved purpose schema using a single strict object on the issuer route. Require an exact match with the server-resolved beneficiary and published policy. Only the safe product label (for example Day pass) can enter the shared summary. Move ambiguous or sensitive titles to private review. The tuple describes only the illustrated purpose. Use distinct registered variants for each supported set and schema version. Validate locale-safe values and allowed proof level in the service. Do not allow arbitrary string field paths. The server derives expiry, audience, authority, scope and organization. A scanner cannot choose a principal or submit `approved: true`. A client cannot call Accept with a subset or superset that the holder never saw.

Paths below are proposed under `/api/v1`. Apply [channel-specific idempotency and versioning](api-contracts.md), origin and CSRF checks, no-store, rate limiting and existing problem responses. No API key scopes, public capabilities or general-purpose webhook grants for these routes.

| Method and route | Principal and required effect |
| --- | --- |
| `GET /me/profile/passes/{id}/sharing` | Strict personal session. Return [PassQuestion](pass-sharing.md) summaries from the server. Resolve the actual beneficiary or delegated action. Multiple matches return only the [authorized chooser](pass-sharing.md). Select with an account-local `relationshipId` and `relationshipGeneration`. Validate them and the delegation at every step. No new pass access, card inventory or additional redemption. |
| `GET /me/profile/sharing`, `GET /me/profile/cards/{id}/sharing` | Account inbox, optionally filtered by an owner-only assignment alias. Project the same pass results and any permitted card-only records after rechecking control and current generation. Keep ended receipts separate. |
| `GET /me/carriers`, `PUT /me/profile/primary-card`, `DELETE /me/profile/primary-card` | Personal inventory and preference. Strict owner. PUT accepts `PreferredCard`. Use CSRF, revision `If-Match` and idempotency on both writes. Reject stale or unowned rows. Return only the new preference and revision. |
| `GET /me/profile/requests/{id}`, `POST /me/profile/requests/{id}/decisions` | Beneficiary or delegate with explicit authority for this relationship generation, field set and action. Authorize preview, accept, decline and withdraw separately. `PrivateWithdrawal` also applies before there is a grant. Require `If-Match` for the request revision. Fence [later binding and use](pass-sharing.md) against the current decision revision. Require fresh step-up for release. Header `Idempotency-Key` on writes. |
| `POST /me/disclosure-consents` and `DELETE /me/disclosure-consents/{id}` | Same beneficiary or [authorized delegate](pass-sharing.md). Check direct creation and withdrawal separately. Recheck exact generation, fields, policy, version, epoch and action even without a request. Enforce any prior-refusal lock. A direct create cannot bypass the desk. |
| `POST /scan/profile-checks` | Paired staff device, exact pass context and access policy. Evaluate without publishing a scan. Return the next customer step, or the dedicated staff continuation after authenticated staff return. |
| `POST /scan/profile-checks/{id}/decisions` and `POST /scan/profile-checks/{id}/resume` | Same paired device, session, presentation attempt and audience. Record intent or refusal. Resume an existing attempt, without an arbitrary search or sensitive response. |
| `POST /scan/kiosk/profile-checks`, `POST /scan/kiosk/profile-checks/{id}/decisions` and `POST /scan/kiosk/profile-checks/{id}/resume` | Explicitly allowlisted guest-only equivalents, bound to a current interaction and check-in-enabled device. Exact method and pattern, `paused: 'refuse'`. No desk or profile values. |
| `POST /scan/profile-desk/open` and `POST /scan/profile-desk/resolve` | Named operator or badge-authorized assisting manager, paired current site and fresh customer evidence. Open returns case ID, revision, allowed choices and a single `presentationId` bound to actor, session, case, assignment and read. Resolve rechecks the selected permission and spends the presentation and any override with the decision, returning a receipt and next step. |
| `POST /scan/profile-checks/{id}/view` | Named viewer with independent `profile.view` at the correct staffed endpoint. Recheck current consent or card-only authority, assignment, audience and versions. Atomically redeem once into the named private display and create a short-lived view receipt. No body replay after a lost response. |
| `POST /scan/profile-checks/{id}/outcome` | Same viewer and session. Consume the view receipt once, recording the actual comparison result and reviewer under the current epochs. No raw facts. Only a passing required outcome may resume the exact attempt. |
| `POST /scan/profile-desk/receipt` | Identify the prior command by operation key only. Require the same still-permitted actor on the original device and site. A visiting manager uses fresh [status-only approval](on-device-manager.md). Return neutral status and a non-sensitive receipt. |
| `POST /scan/profile-desk/cancel` | Cancel this pending staff attempt or presentation with its original binding. Lose local authority immediately even if the acknowledgment is lost. No effect on completed work. |
| `POST /scan/kiosk/staff/profile-desk/` + `open`, `resolve`, `receipt` or `cancel` | Four exact allowlisted staff-only paths, `paused: 'refuse'`. Require the fresh personal-PIN BadgeIn binding and a single case. Never accept a visiting override or a public guest credential as authority. |
| Existing scan commit routes | Include an optional versioned continuation when required. Missing on a protected case, wrong session, policy drift or reuse for a different action must reject or route to the desk. A server-minted continuation is only a lookup reference. |

Private review reads return current terms and the two policy settings. Require `If-Match` on a private decision and the caller’s authenticated context plus request ID and matching notice digest. Recompute both settings at the writer. Never allow the decision body to supply them. Legacy clients with no understanding of these terms cannot answer. For a voluntary receipt after admission reuse the staff or Lobby `profile-checks` routes with a strict `visit_receipt` start variant and a short-lived server-issued result handle. Require a completed online operation, same device, audience, authenticated visit and current request. At offer and decision, match the authenticated result’s operation and line to the valid `profile_check_scopes.first_operation_id` and `first_line_ref` and verify the recorded channel, credential and binding versions. A later visit, reversal or mismatch closes the interaction without exposing the reason. Permit `ReceiptOffer` or a generic closed result only. On acceptance the writer can issue a delivery intent, never a scan continuation, exception or gate result. A decision on the eligibility request cannot authorize this purpose.

A customer decision can complete in the portal while the terminal waits. Poll with the same attempt and terminal session or deliver a content-free change signal. Never send an account or grant token to the shared device. A stale device receives only a neutral result.

Synthetic desk command after presenting card 4821. This branch has no personal value keys.

```json
{
  "caseId": "019d6567-2020-7123-8000-000000000071",
  "expectedRevision": 3,
  "presentationId": "019d6567-2020-7123-8000-000000000072",
  "choice": {"action": "skip", "reason": "checked_in_person"},
  "idempotencyKey": "019d6567-2020-7123-8000-000000000073"
}
```

A failed proof or unsupported protocol cannot gain admission by falling back to a code, UID, alternate surface or a direct API call. For a committed resolution with a lost response return its same receipt to the same still-authorized principal. If the later admission needs new evidence, return `retap`. A different payload with the same key conflicts. An unrelated actor receives no case information.

For `/receipt`, `receiptFor` is the original resolve key. Use a fresh lookup `idempotencyKey` and keep that key for retries of the same query. Direct staff and kiosk use `DeskReceipt`. A visiting manager uses `AssistedReceipt` with an explicit `approval: {overrideId}` from a new, receipt-only challenge. Use a separate start key for that challenge. Verify the requester, original decision actor, site, device and status-only binding. Record the neutral response and spend the lookup authority once in the same checked batch. An exact retry in that authenticated interaction returns that response. Do not infer a grant from recency. An unrelated lookup must not disclose whether a decision exists.

Use the resolution idempotency key as the operation ID. Retain only that opaque reference in the protected device recovery journal. After a lost response erase sensitive inputs and recover status after fresh authorization. An expired single-use privilege is neither necessary nor sufficient to read the receipt. Missing and unrelated outcomes look alike. Keep an uncertain decision pending until reconciled, and never resubmit a form automatically.

## Integration map

All paths below are relative to `src/` on [the inspected application revision](existing-system.md). Preserve route → service → repository. Inject the clock and IDs. No implementation is part of this proposal.

| Existing owner | Required change |
| --- | --- |
| `worker/app-routes-tenant.ts:tenantMounts` and `worker/modules/me/{routes,routes-approvals}.ts` | Register the more specific `/api/v1/me/profile` router **before** `/api/v1/me`. Keep the ordinary 64 KiB limit except on the exact protected photo upload (1,000,000 bytes). Mount `routes-profile.ts` under explicit `platform/auth.ts:requireStrictSession` and `platform/sign-in-guard.ts:assertStepUp` where required. Reuse the private decision UI patterns, never an unrelated prior approval. A general holder session alone cannot grant access. |
| `worker/modules/people/`, proposed | `check.ts` evaluates precedence, `decision.ts` grants, declines or withdraws, `desk.ts` resolves staff cases. `repo-checks.ts`, `repo-desk.ts` and `repo-releases.ts` own scoped statements and encrypted data access. |
| `worker/modules/scan/routes.ts`, `guard.ts:requireScanActor` | Register `routes-profile-checks.ts` and `routes-profile-desk.ts`. Introduce independent staff capabilities `profile.card_write`, `profile.reset` and `profile.skip`. Require live scope, site, device, role and named staff at each decision. Keep role checks separate from device surface. |
| `shared/contracts/{scan-badges,scan-badge-step-up}.ts` and `worker/modules/scan/{routes-override,routes-staff-badge}.ts` | Extend the existing [in-person approval and staff sign-in](on-device-manager.md) paths. Separate a request to attend from authority to review. Preserve act and undo wire compatibility. |
| `worker/modules/kiosk/routes-scan.ts:registerKioskScanRoute`, `scan.ts:kioskScan` | Existing code calls `act` and publishes a result. Add a preflight before any protected effect. Use the existing request principal, `lookup-gate.ts:requireSelfCheckIn` and `scan/guard-kiosk.ts:kioskGate`. Never use the public resolve path as a silent preflight. |
| `shared/contracts/scan-kiosk-api.ts:KIOSK_ALLOWED_ENDPOINTS` | Add exact guest routes with the restricted response union. Allowlist staff-only paths separately and check the live staff binding. No authority in a generic `KioskView`. Preserve existing kiosk refusal limits for all other routes. |
| `worker/modules/scan/resolve.ts:foundOf`, `tag-choose.ts`, `act.ts:act` and `act-claim-grant.ts:claimGrant` | Factor a no-publish resolution step. Resolve candidate first, consume dynamic evidence once and keep a scoped internal presentation reference. No plaintext tag or proof in a client continuation. Any expired SUN presentation requires another tap. |
| `scan/act.ts:act`, `scan-write-grant.ts:scanWriteGrant`, `act-check-in-grant.ts:openCheckInGrant`, `group.ts:actGroup`, `act-value.ts:commitValue` | Pin effective policy and check epochs within the guarded business write. Consume a matching result with all required party lines, usage, capacity, audit and receipt. Check each gated entry point even when a legacy client skips preflight. |
| `kiosk/confirm.ts:kioskConfirm`, `walk-in-signatures.ts:storeAcceptances`, `approve.ts:issueApproval`, `handoff.ts:issueHandoff` | Re-evaluate the same policy before completing protected actions. An admission override, terms acceptance, badge or pickup link never authorizes Person disclosure. |
| `web/scan/kiosk/{controller,reduce,reduce-flow,types}.ts` and `screens/kiosk-stage.tsx` | New guest-only review and referral states, input exclusion and cleanup. `SlateCard` reuses the existing neutral refusal copy. Clear `lastRefusal` and omit `onAsk`. Do not issue `kiosk_admit`, a scan ID or approval grant. Report only the neutral home heartbeat. |
| `web/scan/scan-loop.tsx` and `operator/workspace/record-slot.tsx` | Mount a private handoff and a staff-only case in the record slot. Enforce the [reader boundary](reader-architecture.md), staff return, named case permissions and projection privacy. No names or decisions in the activity feed. |
| `web/portal/account-page.tsx`, `web/portal/approvals-card.tsx` | Keep personal manager approval receipts intact. Add an inbox and card filter. Mount review in private `pass-detail-page.tsx:Detail` only. Invalidate on decision, withdrawal, assignment change, account recovery or eligibility change. |
| `scan/batch.ts:syncBatch` and `shared/scan-offline.ts` | Do not add private claims to the sealed scan queue. Deny protected service without a still-valid pre-issued decision within the leased writer's explicit scope. An independent offline reader cannot infer absence of a refusal from its cache. |

Add the personal and scan contracts through the coordinated shared-contract process, version changes, changelog, surface and authority inventories, client capability gate, generated OpenAPI and SDKs. No public SDK method reads personal grants, preferences or inventory. Extend job kinds for expiration, delivery repair and erasure. Metrics count outcomes, retries and latencies by policy cohort only. Suppress small cells. Keep raw terms, personal values, decisions, stable aliases, card identifiers and QR material out of general logs and analytics. No default external webhook for an individual decision.

## Races and acceptance

| Reproduction | Pass condition |
| --- | --- |
| One offered invitation on two phones and a kiosk | First authorized final choice wins. Others see a closed interaction. Unauthenticated shared intent cannot overwrite a verified decision. |
| Delegate can preview one of two family members, then tries Accept or a sibling’s URL | Refuse both. No sibling details, inventory or action. With a separate decision right, revoke it between preview and commit. The stale commit must fail. |
| Same dynamic URL reaches two readers, or is replayed after refusal | One fresh reservation. No second presentation, admission or counter rollback. |
| Delayed retap on a superseded assignment or stale epoch | Reject. A valid new tap starts a new check on the current binding. |
| Two desk operators select save and skip | One fenced revision. No residual live local set alongside the new waiver. Loser refreshes. |
| Staff reset followed by a double tap, cancellation or stale Accept | One invitation. No data on cancel. Old attempt cannot spend the new nonce. |
| Lost response after staff write or after gate write | Resolve original operation under fresh authorization. No second write, waiver, ticket or entry. |
| Profile changes after private preview | New review of affected values before one-time release. Only existing follow-update grants refresh automatically. |
| Withdrawal after display, before check-in | Keep the access receipt. Reject the stale admission check, clear the display and obtain a permitted alternative. |
| Move to another audience, scan a copied UID, submit a different binding, transfer, replacement or recovery | No cross-card manual response, inherited permission or decision on the wrong subject. |
| Protected party, last guest fails | No partial debits or admissions. An already viewed claim is not “undisclosed”. |
| Decline with back-to-back kiosk users | Neutral result. No field, reaction, pass, previous approval CTA or late network result leaks into the next visit. |
| Unsupported client, disconnected device or deny list beyond freshness | No new authority. Protected transaction stops. Unrelated authorized operations continue under their own policy. |
| Policy change during a venue lease | Apply the agreed bounded lease or fail closed. If immediate central refusal is mandatory, do not issue that offline lease. Never create two writers by reconnecting. |
