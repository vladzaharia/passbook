# API, bridge and event contracts

**Proposed additions.** Add typed credential routes under `/api/v1` using the same scan service. Coordinate `src/shared/contracts/scan-act.ts:ScanInputSchema`, `TagReadSchema`, native evidence and batch handling with the reader owners. A failed or incomplete secure presentation cannot become a UID lookup.

## Channel rules

- `src/worker/platform/openapi.ts:register` owns request and response declarations. Apply the existing API version, origin, CSRF, key, test/live, SSO, native session, plan and rate guards. The actor derives mode and tenant. Compare the signed fields to those values. Do not select them from an untrusted payload.
- Preserve `docs/api.md` conventions. New scan writes take a body `idempotencyKey` using `scan-base.ts:UuidV7Schema`. Other external writes take `Idempotency-Key`, 1–200 characters. Use `If-Match` for expected versions on administrative mutation. Issuance and settlement do not accept API keys from browsers.
- Separate a business `transactionId` from a per-step idempotency key. Preallocate UUIDv7 operation IDs under signed reader authority if offline. Uniqueness is enforced at the owning writer. A retry reuses the same semantic input. Same principal, method, resource and key with a different semantic request returns `422 IDEMPOTENCY_KEY_REUSED`. Keep existing endpoint-specific differences unchanged. Cache only non-secret status and proof references. A lost secret-bearing enrollment response requires authenticated status or re-enrollment.
- Scope a signed terminal request to endpoint and operation, reader generation, scanner, tenant, mode, session and transaction. Authorize the receiving endpoint independently of possession of an intent. Refuse a foreign ID with a scoped absence response and rate limit repeated invalid proofs. No client-supplied `assurance`, `approved`, `balance` or `cardType` claim determines a grant.
- Validate encoded and decoded sizes before parsing nested records. For new scanner routes limit each proof envelope to 8 KiB decoded, batches to 32 items and 256 KiB encoded body, whichever comes first. Keep the existing scan code batch limit of 50 unchanged. Use separate upload throttles and bounded decompression. Secret-bearing responses require private no-store handling.
- Keep personal signing separate. Use a fresh authenticated client and a single-purpose upload bound to request, proof role, approved digest, length and algorithm. Allow up to 256 KiB per detached CMS proof including chain and time evidence, up to three approved proofs per request. Reject excess before parsing. Larger archival documents remain in a separate encrypted store referenced by immutable digest and length. Never truncate a chain to fit a scanner field.

## Customer and manager contracts

The authoritative [profile check wire contract](consent-protocol.md) and [manager route table](on-device-manager.md) extend the same scan API. The staff and Lobby bodies are separate strict schemas. Return a dispatch reference only to a paired Help controller with the assisted referral operation enabled. A neutral referral confers no authority. Existing act, kiosk confirmation, batch and group routes must enforce the policy even if a client omits preflight. Keep media-specific Java and DESFire variants below disabled unless [separately qualified](hardware-hold.md).

| Operation | Existing contract to extend | Guarded result |
| --- | --- | --- |
| Manager assists a named requester | `scan-badges.ts:OverrideStartSchema` adds `kind: 'profile'` to `POST /scan/approvals/override`. Preserve `OverrideConfirmSchema` and `OverrideGrantSchema` on `POST /scan/approvals/override/{id}`. | One approval tied to one staff attempt or a status query. No automatic act or undo. Require a current personal PIN. |
| Manager uses Lobby | `scan-badge-step-up.ts:BadgeSignInSchema` may request a personal PIN on `POST /scan/staff/badge`. Keep `BadgePinSchema` on `POST /scan/staff/badge/pin`. | Verify actual staff binding and PIN method on every private operation. No override endpoint on the kiosk. On exit clear the staff binding. |
| Guest answers a question | Use `GuestPanel` and the scanner input controls. Define the [decision body](consent-protocol.md) in `scan-profile-checks.ts`. Leave `KioskWalkInSchema` and `AgreementAcceptanceInputSchema` unchanged. | Limit the response to the current request and surface. The staff receipt, walk-in details and waiver each confer no profile access. |

Use a coordinated change to the frozen scanner and kiosk contracts, the staff UI, native capability declarations where relevant, generated route and authorization inventories and per-purpose fixtures. Reject a generic approval for this purpose. Bind every grant to the named operation.

## Proposed routes

Paths relative to `/api/v1` unless marked. “Session” means the current organization-scoped authenticated caller with the named capability. “Fresh” adds strict session and recent step-up, independent of staff authority. Installations prove possession of a registered key in addition to required device credentials. These grants do not imply one another.

| Method and path | Principal | Result |
| --- | --- | --- |
| `POST /platform/carrier-lots`, `GET /platform/carrier-lots/{id}` | Restricted inventory operator, fresh with independent in-house or authorized bureau officer approval for release | Accepted manifest, component and quarantine counts. No tenant directory. |
| `POST /credential-issuers`, `POST /credential-issuers/{id}/trust-revisions` | Issuer administrator, fresh plus independent trust approver | Stage issuer, pinned purposes and version. No raw roots. |
| `POST /credential-issuers/{id}/tag-catalogs` | Fresh issuer policy administrator with independent approval of audience, purpose, permitted evidence and risk | Publish one immutable signed catalog under a trusted key epoch. Return ID, digest and effective interval. No arbitrary signing operation. |
| `GET /credentials`, `GET /credentials/{id}` | Session or new `credentials:read` | Scoped status, audience and pending work. No cross-issuer inventory. |
| `POST /bearer-issues`, `GET /bearer-issues/{id}` | Fresh issuer with scoped issue authority, no self-claim or general API key | Reserve one approved order unit and pass, then return the job reference. Expose issuer-local status only. |
| `POST /card-impressions`, `GET /card-impressions/{id}` | Fresh fulfillment operator with the issuer grant and separate print authorization for any personal fields | Reserve a proposed [impression](physical-identity.md) under the assignment. Return the scoped reference and status. No image or private carrier ID. |
| `POST /credential-jobs`, `GET /credential-jobs/{id}` | Fresh issuer operator or explicit `credentials:issue` for constrained issuer requests | Typed preparation, target and state. A key may request an allowed issue, never approve its own trust update. |
| `POST /scan/credential-jobs/{id}/steps` | Assigned reader and current authorized scanner actor with job lease | One verified scanner job step |
| `POST /credential-stations/{id}/steps` | Separately enrolled issuer or authorized bureau station and operator with exclusive, signed job lease | One authorized relay step or verified status. No public APDU endpoint. |
| `POST /credentials/{id}/bindings`, `POST /credentials/{id}/suspensions`, `POST /credentials/{id}/revocations` | Named issuer role or explicit `credentials:manage` within allowed issuer scope. Wider reassignment requires fresh human approval. | Versioned binding or revocation and delivery progress |
| `POST /me/carrier-claims`, `GET /me/carriers`, `POST /me/carriers/{id}/loss-reports` | Authenticated holder. Fresh for claim. Emergency suspension remains available to an authenticated owner. | Private custody result and per-issuer propagation, no transfer by possession |
| `GET /me/carrier-claims/{id}`, `POST /me/carrier-claims/{id}/steps` | Fresh holder, scoped temporary relay key and private claim lease tied to this fulfillment | Only the authorized claim, proof or update step. No general installation role. |
| `GET /me/profile/requests/{id}`, `POST /me/profile/requests/{id}/decisions` | Current beneficiary or independently authorized representative. Strict personal session and action-specific rights. | Return the [pinned requirement and timing](pass-sharing.md). Decide on the exact revision through the [consent protocol](consent-protocol.md). No writable policy fields. |
| `GET /me/profile/passes/{id}/sharing`, `GET /me/profile/cards/{id}/sharing` | Strict personal session, current beneficiary or narrow delegation for pass views. Card filtering additionally requires the assignment owner. | [Pass requests, active grants and receipts](pass-sharing.md), optionally filtered by active assignment. No private values in the index. |
| `PUT /me/profile/primary-card`, `DELETE /me/profile/primary-card` | Strict owner, CSRF, `If-Match` and idempotency. Validate active assignment at commit. | Update or clear the private display preference only. Stale revision returns 412. |
| `POST /me/disclosure-consents`, `DELETE /me/disclosure-consents/{id}` | Strict beneficiary session or explicit delegate for that action, relationship generation and outputs. Fresh approval. | Consent receipt or withdrawal, no raw evidence |
| `POST /credential-readers`, `POST /credential-readers/{id}/policies` | Fresh scanner administrator, trusted installation enrollment or signed policy review | Endorsement, service and firmware allow-list. Initial device possession alone insufficient. |
| `POST /me/admission-preselections`, `POST /me/admission-preselections/{id}/pairings`, `DELETE /me/admission-preselections/{id}` | Strict consenting holder, writer-confirmed approval and single-use lane challenge for pairing | [Prepare, pair or cancel](party-admission.md) one exact party plan. No advance debit. |
| `POST /scan/credential-intents` | `requireScanActor` with approved reader, purpose and staff, including a commissioned terminal acting with a scanner credential | One short-lived signed intent, normally 30 seconds to present. Expired proof or changed consequences require a fresh challenge. |
| `POST /scan/credential-transactions/{id}/presentations` | Same actor and reader, live intent | Verify and evaluate. For an authorized automatic action, commit once. Otherwise return choice, pending or refusal. |
| `POST /scan/credential-transactions/{id}/choices` | Same scoped actor with valid continuation and required customer approval | Pin specific effects and authorization. Require fresh proof for retap or new consequence. |
| `POST /scan/credential-transactions/{id}/receipts`, `POST /scan/credential-transactions/{id}/recoveries` | Restricted upload or reconciliation guard with original operation and authorized proof | Import evidence of an existing write or request an authenticated status instruction. Never renew a debit. |
| `GET /scan/credential-transactions/{id}` | Authorized original installation or scoped recovery supervisor | Stable result or pending state. Only the original live actor and installation may read a private chooser. No new effect. |
| `GET /scan/credential-transactions/{id}/choices?cursor=…` | Original live scanner actor, installation and unexpired signed scope | Up to 32 opaque choices, a signed continuation and optional `nextCursor`. No choices for recovery or display-only clients. |
| `GET /scan/credential-bundles/{id}`, `POST /scan/credential-batches` | Commissioned installation with approved upload or local decision role | Authenticated policy bundle or per-item evidence dispositions and contiguous checkpoints |
| `POST /credential-sites/{id}/allocations`, `POST /credential-allocations/{id}/closures` | Fresh venue operator plus signed receiving or closing authority | Fenced service delegation. No monetary balance mutation. |
| `GET /me/value-wallets`, `POST /me/value-wallets/{id}/allocations` | Strict holder, fresh for monetary action plus financial authorization | Available, held and outstanding reserve. Allocation issues a controlled load job. |
| `POST /payment-merchants`, `GET /payment-merchants/{id}` | Fresh seller administrator | Verified onboarding handoff and capabilities |
| `POST /me/payment-setups`, `POST /me/payment-agreements`, `DELETE /me/payment-agreements/{id}` | Strict holder and fresh method or agreement approval | Hosted setup, versioned consent or revocation. No PSP credential returned to merchant. |
| `POST /payment-orders`, `GET /payment-orders/{id}` | Authenticated merchant POS or `payments:orders` constrained to a seller | Fixed quote and status. Opening an order cannot collect it. |
| `POST /me/payment-orders/{id}/confirmations` | Holder for the signed order and attempt, fresh as required | Commit immutable `payment_approvals` evidence for one channel and amount. For linked collection bind method, merchant and agreement revision. For hosted Checkout approve the order only. Express decisions need an approved holder-verification flow. |
| `POST /me/payment-mandates`, `DELETE /me/payment-mandates/{id}` | Strict holder, fresh consent or withdrawal with version check | Optional approved program. Pin terms, notice and limit. A privileged job creates one `payment_occurrences` row per due interval and mandate ID after eligibility and revocation checks. No scanner role or automatic switch to another method. |
| `POST /payment-orders/{id}/refunds`, `GET /settlements` | Fresh refund operator with approval thresholds, reporting session or `settlements:read` on GET only | Reserved refund or settlement view. Separate privileges for payout or payee change. |
| `POST /hooks/payments/stripe` outside API prefix | Verified provider webhook only | Persist scoped event before success response |
| `/access-control/controllers` and `/transit/networks/{id}` | See [controller](access-control.md) and [fare](transit.md) operations | Signed policy, observation and fare events. `transit:read` is aggregate reporting only. |
| `/me/certificates` and `/me/signing-requests` | Fresh strict session and separate trusted signing client | [Approval and verification](signing.md). Never part of the ordinary scanner union. |

The [owner profile API](person-profile.md) adds the scoped profile router and recipient requests. [Site comparison](operator-history.md) adds independently guarded reads. [Evidence capture](document-check.md) uses a separate administrator case and device authorization. Omit document payloads and historical field values from ordinary scan results. The [party admission schema](party-admission.md) extends both start and signed intents with one consistent, role-aware count. The original single-entrant, seat choice and bundle contracts retain their meanings.

### Mount before registering routes

In `src/worker/modules/scan/routes-guards.ts:mountScanGuards` add explicit `router.use` entries for every new path and method. For live intent, presentation and choice require `requireScanActor` with the correct operation capability plus actor, device, reader, purpose and staff gates. Registration alone does not attach the guard. Update the closed native session inventories in `src/shared/contracts/app-session-{scope,routes}.ts` for authorized live flows. `scan-kiosk-api.ts:KIOSK_ALLOWED_ENDPOINTS` remains closed. A guest kiosk receives a minimal mediated result only, with no access to staff enrollment or recovery. Keep the POST allow-list in `guard-api-key.ts:KEY_ROUTE` and `routes-key-access.ts:tillKeyAccess` unchanged. A till needs an enrolled scanner credential and reader proof for these new operations. No new scan operation accepts an API key alone.

For historical batches, receipts and recovery use a new inventoried `requireCredentialImport` guard. Require an independently enrolled submitter or recovery officer and proof under the historic reader and allocation at decision time, with site and tenant fences. Do not refresh scanner activity, require today's shift to be open, resurrect a terminal session, waive present revocation for a new use or broaden `guard-session-admits.ts` exceptions. Preserve the original actor. Never infer current staff approval from the upload. Review `guard-credential.ts`, `guard-type.ts` and `session-closed-retry.ts` interactions. A lost installation may submit only through a trusted recovery principal which quarantines uncertain evidence. Limit recovery instructions to STATUS and issuer-authorized read-back.

### Custody and print operations

Use `carrier-fulfillment.ts` with strict, distinct body shapes. For the following proposal import `UuidV7Schema` from `scan-base.ts`. A `reservationId` is a short-lived issuer-local stock reservation. It cannot be resolved as a global carrier ID.

```ts
const BearerIssueSchema = z.object({
  reservationId: UuidV7Schema,
  passId: UuidV7Schema,
  orderLineId: UuidV7Schema,
  validUntil: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict()
const CardImpressionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('plain'),
    reservationId: UuidV7Schema,
    editionId: UuidV7Schema,
  }).strict(),
  z.object({
    kind: z.literal('physical_id'),
    reservationId: UuidV7Schema,
    editionId: UuidV7Schema,
    printGrantId: UuidV7Schema,
    previewId: UuidV7Schema,
  }).strict(),
])
```

Resolve the edition through the approved issuer release. For `plain` allow only non-personal fields including seat and date, and a stock edition with no release only for approved generic bodies. For `physical_id` require the holder's pinned preview and purpose-bound grant. Fail closed on revisions, target mismatch, stale stock, unapproved channel or an expiry outside the sold unit. Use the station step route under the lease for `observe_stock`, `release_impression`, `inspect`, `deliver` and `quarantine`. Allow `deliver` only after required media and print proofs. Reject new physical output while any prior copy is unresolved. Audit reservation, disposition and proof references without display fields. Never send images to an SDK webhook.

### Transaction state

Persist each version of the signed intent, challenge, choice, single-use write authorization and result in `credential_transaction_steps`. Bind the original semantic digest and stable child scan IDs to the parent. A later intent for the same order cannot change price or merchant. For a card writer, a successful presentation or choice only releases a narrowly bounded mutation authorization to the trusted reader. Mark the operation pending before release. The reader journals the fixed effect, executes it once and submits its verified receipt. Only that result can close the pending effect. Disconnected terminals follow the equivalent delegated state machine locally. A lost authorization reply, expired challenge or staff logout can lead to recovery, never a new write permission while the old one might still commit. A changed consequence requires a separate confirmed instruction after positive closure.

## Typed intent and evidence

Import `PartyRequestSchema` and `validParty` from the [party contract](party-admission.md). Negotiate that capability before sending the optional field. Reject a party request if its full terms cannot be enforced.

Representative TypeScript and Zod for `src/shared/contracts/scan-credentials.ts`. Import `z` from Zod, `IdSchema`, `ModeSchema` and `TimestampSchema` from `common.ts`, and `UuidV7Schema` from `scan-base.ts`. The issuer validates scope-specific requirements in addition to shape. Internal IDs mapped onto the radio must be 16 bytes. Use a scoped wire reference for opaque IDs.

```ts
const Purpose = z.enum([
  'admission', 'access', 'value', 'transit', 'purchase', 'identity', 'enroll'
])
const Profile = z.enum(['basic', 'sun', 'java', 'desfire'])
const B64 = z.string().regex(/^[A-Za-z0-9_-]+$/)
const U32 = z.number().int().min(0).max(4294967295)
const Amount = z.number().int().min(1).max(2147483647)

export const CredentialStartSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  readerId: UuidV7Schema,
  purpose: Purpose,
  actionId: z.string().min(1).max(32),
  resourceId: IdSchema,
  quantity: z.number().int().min(1).max(10),
  orderId: UuidV7Schema.optional(),
  party: PartyRequestSchema.optional()
}).refine(validParty)
  .refine(x => (x.purpose === 'purchase') === (x.orderId !== undefined))

```

Issue a signed intent only after the reader and current policy intersect. Return Basic and SUN only where explicitly authorized. The reserved Java and DESFire enum members cannot be negotiated while those studies are on hold. A combined carrier would select one protocol per operation.

```ts
export const CredentialIntentSchema = z.strictObject({
  version: z.literal(1),
  transactionId: UuidV7Schema,
  orgId: IdSchema, mode: ModeSchema,
  audienceId: UuidV7Schema, readerId: UuidV7Schema,
  scannerId: IdSchema, sessionId: IdSchema,
  purpose: Purpose, actionId: z.string().min(1).max(32), resourceId: IdSchema,
  quantity: z.number().int().min(1).max(10),
  policyVersion: U32, authorityGeneration: U32,
  challenge: B64.length(22), intentSalt: B64.length(22), expiresAt: TimestampSchema,
  policyDigest: B64.length(43), termsDigest: B64.length(43),
  profiles: z.array(Profile).min(1).max(4),
  party: PartyRequestSchema.optional(),
  purchase: z.strictObject({
    orderId: UuidV7Schema, merchantId: UuidV7Schema,
    amountMinor: Amount, currency: z.string().regex(/^[A-Z]{3}$/)
  }).optional()
}).refine(validParty)
  .refine(x => (x.purpose === 'purchase') === (x.purchase !== undefined))

export const CredentialEvidenceSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  transactionId: UuidV7Schema, readerId: UuidV7Schema,
  profile: Profile, intentDigest: B64.length(43),
  readerGeneration: U32, readerSequence: U32,
  envelope: B64.max(10923)
})
export type CredentialIntent = z.infer<typeof CredentialIntentSchema>
export type CredentialEvidence = z.infer<typeof CredentialEvidenceSchema>
```

Use a separate authorized origin schema for a holder enrollment or controller without a scanning session. Its signed authority and purpose must identify that origin instead of inventing scanner IDs. Never let the caller choose which origin guard to bypass. The start schema above is specific to `/scan`. The shared result and bridge interface are defined in [reader architecture](reader-architecture.md).

**Intent encoding.** Keep the JSON DTO for validation. Sign the deterministic CBOR map of these exact property names and values using [the COSE profile](card-data-formats.md), without absent optionals, empty fields or unrecognized keys. Require canonical unpadded base64url fields and exactly 16 decoded bytes each for the challenge and the independent random `intentSalt`, and 32 digest bytes. Keep the salt inside the private signed intent. Only its enclosing intent digest goes over the public radio channel. Enforce positive active versions, supported currency, distinct allowed profiles in order and known product and purpose. Use Unix ms in this map. Round expiry down to seconds for the radio. Resolve `policyDigest` and `termsDigest` against signed, bounded local or online material. These objects specify the reader routes, evidence floor, resource, restrictions, approval policy, allowed direction, event, location, order lines and any fare terms. Refuse if missing. The NFC request commits to the exact signed payload digest. Never reserialize untrusted JSON to decide what was signed.

**Evidence intake.** The host sends a signed device envelope sealed to the intended service. Bind endpoint, intent and reader generation/sequence in protected content. Require the profile-specific variant inside that signature. A Basic read carries the normalized tag input. SUN carries the original, unmodified dynamic read. Java carries the reader request and card-signed response, issuer certificate, relevant grants and committed receipt where applicable. DESFire carries the application identity and approved HSM verification result or SAM-backed terminal witness with needed protected commit evidence. Secure messaging keys and unrestricted protocol transcripts stay outside the page and logs. An ordinary reader signature alone cannot stand in for card evidence. Use the session validation procedure for each profile. Reject noncanonical base64url, mismatched inner and outer fields, excessive depth, duplicated keys, no-op extensions and an unmatched transaction path.

### Restricted shared-card verdict

Keep the public presentation endpoint. Its service calls private `carriers/verify-presentation.ts:verifySharedTap` when signed policy and sealed evidence identify [shared stock](public-supply.md). Authenticate the registered host and writer independently. A reader cannot name an issuer keyset or choose its own proof strength. No API-key scope grants raw verification access.

Proposed deterministic CBOR payload for a [COSE_Sign1](card-data-formats.md) proof issued by the PassBook verifier. Use the specified UUID encoding, 32-byte SHA-256 digests, verifier-only signing keys and a distinct protected key identifier. All generations are positive u32 and times are UTC ms. Verify position, length, suite, issuer, protected context, writer and scope before using a field.

```text
sharedVerdict = ["passbook.sun.verdict", 1, verdictId, orgId, mode,
  audienceId, credentialId, credentialGeneration, bindingKind, bindingRevision,
  readerId, readerGeneration, writerId, authorityGeneration,
  transactionId, stepId, intentDigest, sealedEvidenceDigest,
  issuedAt, expiresAt]
```

The credential ID is pairwise within this audience. `bindingKind` is 1 for registered, 2 for bearer and 3 for loan. `bindingRevision` is a positive u32 epoch of this binding, advanced on any change to its relationship and selected scope, bearer issue and pass, or loan and sponsor authority respectively. Fence or refresh projections before relying on them. Reject unknown kinds, a stale epoch or an unrecognized proof shape. The independent [handover proof](public-supply.md) returns only a private job result, never this payload. The intent and authenticated request bind session, actor, purpose, policy and any order or party terms. Digest the sealed envelope for recovery. Omit tag UID, URL, counter, carrier, profile history and global account ID. A successful verdict conveys dynamic MAC, fixed UID agreement and central freshness only. Use the earliest of intent expiry, grant expiry and five seconds after verification for initial redemption. Redeem once into one live transaction at its named writer. Bind any choice continuation to that same transaction with its own short expiry. Recheck credential, authority and policy on completion. A fresh proof may be required. Retries return committed state without another passage.

For [compact v1](offline-tags.md) policy identifies transport, catalog digest, issuer scope and required proofs. Bind the policy to the immutable product terms before signing. A reader may require stricter evidence. Carry raw signed bytes inside protected evidence for the authorized verifier. Separate `staticRecordVerified`, `dynamicMacVerified`, `counterScope`, roster/catalog revision and deferred disposition. A reader claim alone cannot establish those facts.

### Example admission and selection

Synthetic paired scanner starts the exact game admission. The server loads mode, audience and event from the paired session. The authenticated host receives the intent bytes separately. The submitted quantity can be reduced only by an explicit new approval and revised intent.

```json
{
  "idempotencyKey": "019d6567-2020-7123-8000-000000000011",
  "readerId": "019d6567-2020-7123-8000-000000000012",
  "purpose": "admission",
  "actionId": "entry",
  "resourceId": "game-a",
  "quantity": 1
}
```

The terminal receives a display projection. Privately scoped authorized choice details are returned by authenticated status. The tokens are illustrative opaque references, usable only by this actor for the named transaction, version and expiry.

```json
{
  "transactionId": "019d6567-2020-7123-8000-000000000013",
  "state": "choice",
  "reason": "SEAT_CHOICE",
  "continuation": "synthetic-bound-continuation",
  "expiresAt": 1798761660000,
  "choices": [
    {"token": "example_A12", "label": "Section A · Seat 12"},
    {"token": "example_A13", "label": "Section A · Seat 13"}
  ]
}
```

```json
{
  "idempotencyKey": "019d6567-2020-7123-8000-000000000014",
  "selection": ["example_A12"],
  "continuation": "synthetic-bound-continuation"
}
```

The service checks continuity, current reader and requester, holder version, policy and choice revision. A server-only choice may complete after removal within the verified scope and proof lifetime. An inline consume can finish in the authorized RF session. Require fresh authority and card proof for a new card session, expired proof or a change to the approved intent or consequences. A client cannot supply an alternate pass, price or AID. The final projection is `{"transactionId":"019d6567-2020-7123-8000-000000000013","state":"approved","receiptId":"019d6567-2020-7123-8000-000000000015"}`. A repeated status request returns that result, never a second authorization to operate a gate.

### Batch reconciliation

A batch has a scan-style key, authenticated installation, journal generation and bounded `items`. Each item has its own transaction ID, persistent reader sequence, exact signed decision, receipt or absence and encrypted evidence. Reject malformed or foreign envelopes before import. For a valid batch return per-item status and the highest durably accepted **contiguous** sequence. Separate delegated card-stream acknowledgements from reader upload custody. A response projection with proofs omitted for readability follows.

```json
{
  "readerId": "019d6567-2020-7123-8000-000000000012",
  "readerGeneration": 3,
  "items": [
    {"readerSequence": 40, "state": "duplicate"},
    {"readerSequence": 42, "state": "pending_gap"}
  ],
  "through": 40,
  "missing": [{"from": 41, "through": 41}]
}
```

After recovering 41 the consumer verifies both effects and can advance to 42. A projection alone never frees the card log. Verify the signed issuer ACK for the precise stream. `received` is custody, `accepted` is the durable applied result, `duplicate` preserves original state, `pending_gap` is retained, `rejected` and `disputed` require the documented negative outcome or review. A valid historical debit is never discarded merely because a current credential expired.

## SDK and webhook contracts

Add `credentials:read`, `credentials:issue`, `credentials:manage`, `payments:orders`, `settlements:read` and `transit:read` to the coordinated `ApiScopeSchema` change. Map to new role capabilities in `src/shared/contracts/org-membership.ts` and `platform/api-scopes.ts`. Update `api-keys.ts:MINTABLE_SCOPES`, `platform/api-scopes.ts:presetScope` exclusions, and `modules/api-keys/access.ts:CHILD_NEVER` for privileged scopes. Apply `CREDENTIAL_SCOPES` to the explicitly live-only organization issuance and management keys. Keep test issuance on independent test identities and simulated stations. Restrict issue, manage and order capabilities to explicitly named tenant keys and approved programs. No implicit inheritance from an admin preset or parent API key. Existing `scans:write` can identify an approved named till with `x-passbook-device` under current limits. It cannot impersonate the reader or a customer. Keep personal, operator and private service operations off public API keys. The issued pass ID cannot authorize disclosure. Exclude private account fields, card preferences, beneficiary links, grant history, attestation results and staff cases from public SDKs and webhook bodies. Mount personal schemas in the authenticated portal only.

For key-callable operations add examples, named operations, replay behavior and error codes to OpenAPI. Generate TypeScript, Python and Go clients, review CLI and webhook helpers and preserve unknown event tolerance. A partner SDK can request a job, query status and verify a supported event. It cannot bypass the native host, HSM or site authority.

Extend `src/shared/contracts/webhooks-events.ts:{WEBHOOK_EVENT_TYPES,WEBHOOK_DATA_SCHEMAS,WebhookEventSchema}`, labels, sample and replay paths. Explicitly exclude confidential types from the default `OutboundEventTypeSchema` connector expansion. Add opt-in tenant events such as `credential.suspended`, `credential.job_completed`, `credential.receipt_disputed` and `payment.order_changed` under an approved API version. No payment method, issuer key, raw identifier, subject profile or personal signing data. The sample version is proposed. Keep existing endpoint versions unchanged.

```json
{
  "id": "019d6567-2020-7123-8000-000000000019",
  "type": "payment.order_changed",
  "apiVersion": "2026-12-26",
  "createdAt": 1798761700000,
  "orgId": "019d6567-2020-7123-8000-000000000020",
  "mode": "test",
  "pass": null,
  "data": {
    "orderId": "019d6567-2020-7123-8000-000000000021",
    "revision": 4,
    "status": "captured"
  }
}
```

Keep the 8,192-byte webhook limit and existing `x-passbook-event-id`, `x-passbook-event-type`, `x-passbook-timestamp` and `x-passbook-signature`. The timestamp is seconds for each delivery. Authenticate the raw body, tolerate key rotation and deduplicate event ID and business revision. An out-of-order observer retrieves current authorized state. A customer webhook cannot authorize passage, issue a key or post money.

## Failure contract

Normal refusal and choice are decision results. Return 202 when unresolved work has a durable status resource. A lost response is queried with the original identity. Reject auth, schema and state errors through `application/problem+json` and a stable code. Do not include personal or cryptographic material in `detail`.

| Condition | Handling |
| --- | --- |
| Invalid principal or permission | 401 or 403. Foreign resource uses the scoped 404 policy. |
| Stale choice or changed authority | 409 `CREDENTIAL_SELECTION_STALE`, refresh with new consent if needed. Administrative stale version uses 412 `VERSION_CONFLICT`. |
| Unsupported proof or client | Refused `CREDENTIAL_READER_UNSUPPORTED`. Never retry at a weaker level. |
| Previously submitted incomplete request | Return known status or current `409 IDEMPOTENCY_IN_PROGRESS` per operation. Never issue a new effect on receipt uncertainty. |
| Invalid or oversized envelope | 422 `VALIDATION` or 413 at the size gate. No partial interpretation. |
| Provider unavailable or local quota full | Consult existing operation status, respect `Retry-After` on 429, stop new mutations until safe. |
| Conflicting counter | Durable disputed result and incident. Never choose the last arrival. |

Register codes, API version changes, privacy classes, feature flags, route and operation inventories and the dated branch changelog together at implementation time. No endpoint above exists simply because it appears in this design.
