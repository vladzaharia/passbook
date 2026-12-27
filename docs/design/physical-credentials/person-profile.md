# One account, one personal record

**Decision.** Each personal PassBook account owns exactly one private person record. It is the source for the holder's current name, photo, contact details and other reusable personal attributes. A gym, employer or event ordinarily requests fields through the [issued pass](pass-sharing.md) for a stated reason. The holder controls sharing from **Account**. An issuer sees an approved view for its own subject. It cannot open the account or modify other memberships.

This is a logical aggregate. A change to one fact has one authoritative write. Store sensitive attributes, claim evidence and media separately under that boundary. Keep authentication secrets, medical history, raw payment details, private signing keys and organizations' internal records outside a general profile response.

## Who edits what

| Field in the account | Authoritative source | Change behavior |
| --- | --- | --- |
| Preferred name, pronouns, language, contact preferences | Holder, optional | New self-asserted revision. Update current displays that subscribe. Translation or display rules do not change identity. |
| Personal photograph | Holder upload | Effective immediately. Current and permitted prior versions appear in the [operator view](operator-history.md) without approval. An old independent attestation cannot authenticate a new image. |
| Date of birth | The holder can set it once. Subsequent edits require a verified PassBook identity administrator. | First entry is self-asserted. Recalculate permitted age predicates on verified changes. No staff-facing birth-date history by default. |
| Name and verified address | Holder edits ordinary display name. Verifiers attest an exact legal name or address separately. | Apply announced updates immediately. Show **Name** as a clickable change, never past names inline. Supersede affected proofed claims. |
| Email and phone | Verified endpoint services, plus a holder choice for each contact use | Resolve email from `user_emails`. A login address change never adds a new recipient. Follow a changed verified contact only when the grant explicitly includes future changes. |
| Eligibility or relationship facts | Approved issuer for a fact and interval | Show provenance, validity and correction route. A holder cannot grant themselves staff access, a discount, a balance or an age verification. |
| Membership number, emergency instructions for one venue, seats, staff role, payment agreement | Organization or responsible service | Account can list and link to the relationship. Keep its business record in that domain. No propagation from one organization to another. |

Multiple verified email addresses, login providers, sessions and devices can authenticate the same account. A second account gets its own record. Never infer that two accounts belong to the same human from email aliases, faces, payment cards or matching names. For a proven duplicate reconcile the relationships through an attended, audited migration with proof of both accounts. Suspend transfers, resolve pending allocations, obtain new grants and retire one account. Never link two live accounts to the same person.

A parent can manage a dependent's pass under a specific delegation. A dependent with a personal profile has a separate account, managed under the appropriate guardian policy. Accountless visitors, unclaimed holders and borrowed cards remain bounded issuer subjects or loans. Do not manufacture a central person or use a parent's photo for the child. A recipient who claims a pass still has to approve the link. A pure service principal has no person profile.

## Holder experience

1. **Personal details** shows each field, its source, verification state, last change, history and edit or correction action. Let the holder replace, crop or remove the photo. A save takes effect without a second approval. Explain which active relationships follow changes and which providers hold dated copies.
2. **Sharing** on each issued pass shows which fields the request includes, why, who sees history, retention, expiry and alternatives. The ordinary name and portrait subscription can be included in the disclosed membership or access setup. The holder establishes it once through enrollment. Use [pass sharing and customer review](customer-consent.md), with a named [staff resolution](staff-exceptions.md) at the desk or through [Call manager](on-device-manager.md) for a prior refusal. No additional per-edit, per-visit or staff approval. Seek a new decision only for genuinely new uses or legally required choices. Do not infer permission from a pass appearing on the account.
3. **Who can see this** shows each effective recipient, scope, last access, delivery status and withdrawal. Stopping a share blocks new centrally authorized reads. Explain cached copies and legal holds. Offer correction, export, loss reporting and disputes through the privacy surface.
4. **At the door** an eligible staff view updates automatically. The venue's [last successful scan](operator-history.md) sets the comparison point. A new audience, broader release, added offline caching or changed purpose requires its own authorization. A tap alone cannot share the entire profile.

A holder can keep a field private. A mandatory identity check then needs an approved alternative or the service may be unavailable. Record the actual legal basis, notice, retention and complaint path. Do not describe mandatory processing as freely revocable consent. Use the attribute and release controls in [NIST SP 800-63C-4 §§3.3, 3.5 and 3.12](https://pages.nist.gov/800-63-4/sp800-63c/Federation/) as design guidance. Review jurisdictional requirements in [compliance](compliance.md).

## Live views, synchronized copies and records of past events

| Destination | Read and update contract |
| --- | --- |
| Online gym or door | Prefer a live authorized view. Resolve the current field version on demand. A scanner receives only a short-lived scoped image grant. No shared photo URL, public CDN key, central version number or global person ID. |
| Pass display, membership card or authorized partner system | Explicit subscription to selected fields. Materialize only when that system needs a copy. Propagate revisions and removals with acknowledgment. Never make the copy the source of future edits. |
| Offline staff check | Separate, short-lived authorization for a minimized encrypted snapshot on designated devices. Default off. Never include full documents. A stale mandatory picture prevents automatic approval. |
| Certificate, signed eligibility proof, transaction receipt or incident record | Evidence at a specific time. Correct with a superseding record or reissue. Never rewrite prior evidence as though the person looked different on that day. |
| Personalized plastic | Pin a [physical impression](physical-identity.md) under separate print permission. Flag old stock after a relevant change. Replace the card when the printed match is required. |
| Screenshot, downloaded file or unconnected wallet | Issue a replacement or invalidate the old entitlement where needed. A server cannot guarantee erasure or an immediate visual update on these surfaces. |

## Example change across four issuers

The holder replaces photo 7 with photo 8. These version numbers stay private to the account. A and B both subscribed to future photo updates. C asked for an age threshold only. D requested no identity details.

```mermaid
sequenceDiagram
  participant H as Holder
  participant P as Person service
  participant R as Rink membership
  participant G as Gym verifier
  H->>P: Save photo 8
  P->>P: Activate version 8 and record delivery work
  P-->>H: Saved
  P-->>R: Invalidate active view
  P-->>G: Invalidate active view
  R->>P: Read current version
  P-->>R: Photo 8 for staff only
  G->>P: Read current and permitted earlier images
  P-->>G: Current 8 and previous visit 7
```

No reviewer is involved in either update. Neither C nor D receives an event. An independent staff identity attestation of photo 7 remains historical. Never show photo 8 as having that attestation. An exceptional high-assurance service needing separate proof checks that requirement independently of whether a profile edit is published. The physical carrier stays unchanged.

## Set-once fields and verified correction

- **First entry.** Give date of birth the policy `owner_once`. Let the owner review a complete civil date before the first save. Reject future, impossible or ambiguous dates. Store a calendar date without time zone, separate from epoch timestamps. An atomic compare-and-set requires a missing first-set marker. Set `first_set_at` and `first_set_by` and an irreversible self-service lock in the same transaction. One of two simultaneous first saves wins. An idempotent replay returns its receipt. A different proposal needs correction.
- **No self-service reset.** Enforce the constraint in the service and database across PATCH, import, OIDC updates, profile adoption, recovery, merge, delete/re-add and admin forms. Clearing visibility, changing an email or replacing a carrier cannot reopen the slot. An authoritative verified initial population also closes it. Retain only a non-value lock marker after an allowed field removal while the account continues. Apply actual account-erasure requirements separately.
- **Correction.** The holder can request correction. Only a designated PassBook identity administrator can apply it after verifying acceptable evidence such as a passport and its link to the person. A local gym administrator has no such authority by default. Use the [separate document action](document-check.md), an attended manual alternative or approved accessible proofing. No reliance on a mere barcode, check digit or valid chip alone for holder identity. Block self-approval. Require an independent second reviewer for conflicting material evidence or an active age-restriction dispute.
- **Grant.** Bind the case to this account, requesting actor, purpose, proofing policy, expiry and the exact set of corrections. Each field has an expected version, normalized proposal and verified evidence result. Apply only that reviewed set in one fresh privileged grant. If any check fails, change nothing. Preserve the self-service lock, advance claim and field revisions, revoke superseded age grants, notify the holder through an existing verified channel and reissue eligible predicates. The date never appears in the notification. Freeze high-risk reliance on a disputed value until resolution. A rejected change leaves the original intact and supports appeal.
- **Selective history.** Record corrected-by role, decision, source category, time and proof reference. Limit historical date access to approved correction and audit contexts. A holder-entered date cannot satisfy a verified-age requirement. Other fields can adopt `owner_once` only by explicit policy. Ordinary names and pictures remain editable.

## Proposed private data model

Use D1 with the [database conventions](database.md). A live person is global within the holder account like `users`. One user ID is unique in `people`. The live profile is never a source of real attributes for test mode. A test issuer uses a separately provisioned synthetic subject and fixture records, with no live person link, consent or delivery route.

| New private record | Keys, fields and constraint |
| --- | --- |
| `person_fields` | Stable field ID, unique `(person_id, field, slot)` with the sole slot `primary` for singletons. Multiple address and contact slots use the [field catalog](profile-catalog.md). Current version, state, write policy, first-set markers, self-service lock, issuer or holder source and epoch. Bounded field registry. A deleted value has a higher revision and no live value reference. |
| `person_field_versions` | Unique `(field_id, revision)`, encrypted value or reference, origin, content digest, verification status, creation and retention class. Claims reference the exact field revision. Never carry verification flags to a new value. |
| `person_media` | Unique random object locator, owner person, upload lease, format, length, SHA-256 digest, validation status, encryption key reference, activation and erasure state. Immutable private R2 object per revision. |
| `profile_relationships` | Private link from one scoped ID and generation to the exact beneficiary of one issued pass. [Other purposes](pass-sharing.md) use separate resource kinds and cannot authorize an admission. |
| `profile_requests` | Issuer, scoped subject, issued pass and policy version for pass requests, relationship and generation, audience, purpose, fields, required evidence, delivery terms, notice digest and expiry. Bind to an authenticated invitation or existing link. No email directory lookup. |
| `disclosure_consents` and `profile_grant_fields` | One revision per accepted scope. Store relationship basis, allowed field history and disclosure terms at enrollment. Per field pin the selected slot and record output or predicate, minimum assurance, follow-updates, maximum staleness and destinations. Pin pass, beneficiary and subject epochs. Separate standing subscriptions from one-time requests. |
| `profile_destinations` | Private subscription to one effective grant and scoped destination, pass or audience, owner and beneficiary generations, opaque per-recipient version, desired and delivered states. Unique grant/field/destination. Index dirty rows and grant expiry. |
| `profile_change_log` and `profile_deliveries` | One change per field version or grant action, unique work per change/destination. Track expected generations, action, attempts, applied projection version, acknowledgment and next retry. Never place field values in an event. |
| `profile_access_events` | Actor, recipient pseudonym, grant revision, purpose, field categories, time, decision and reference to authorized use. One successful redemption per one-time grant revision. Separate retention and holder-visible history. No image bytes or raw date. |

Enforce an active profile at account creation in the same grant. Backfill missing rows idempotently, reconcile account/profile cardinality and require no orphaned live accounts before enabling central reads. Enforce unique owner, immutable non-null owner FK and account-active checks in both directions. Do not infer proofing from `users.name`, OIDC claims or `primary_email`. Offer the account's display name as an unverified starting value. A prior pass-specific image requires explicit adoption and proof of provenance. Do not pick the newest issuer's photo as the central one.

## API and enforcement

Use `src/worker/app-routes-tenant.ts` to mount a specific `/api/v1/me/profile` router before `/api/v1/me`, as for `/me/data-requests`. `modules/me/routes.ts:meRoutes` accepts holder sessions and sets a 64 KiB body limit. Keep it unchanged for existing callers. Put profile routes in `modules/me/routes-profile.ts`, rules in `modules/people/service.ts` and SQL in `modules/people/repo-*.ts`. Add `src/shared/contracts/{person-profile,profile-sharing}.ts`. Apply [API conventions](api-contracts.md) including idempotency, declared guards and generated examples.

| Proposed route below `/api/v1` | Authorization and result |
| --- | --- |
| `GET /me/profile` | Owner only. A weak session gets only setup status and the route to stronger sign-in. Keep values and history private, no-store. |
| `GET /me/profile/sharing` | Personal inbox. Include only the beneficiary’s own requests and explicitly delegated work. Resolve [each permission](pass-sharing.md) separately. No other account’s profile, inventory or card preferences. |
| `PATCH /me/profile` | Strict personal session, CSRF, current ETag and step-up for changed shared fields. Allow-listed operations. Explicit remove differs from omission. Conflict returns 412 and a new view after authorization. |
| `POST /me/profile/photos`, `DELETE /me/profile/photo` | Strict, recent owner. Bounded upload or explicit removal. Activate by authorized PATCH referencing a validated, owner-bound, single-use upload. A stale upload can never replace a newer image. |
| `POST /profile-requests` | Fresh named issuer administrator for this subject, exact pass where applicable and approved field catalog. Scoped request reference only. No wildcard lookup, arbitrary URL or API-key read of holder data. |
| `POST /me/profile/requests/{id}/decisions`, `DELETE /me/disclosure-consents/{id}` | Beneficiary or delegate authorized for that action, relationship generation and field set. Require recent confirmation of the terms. Use the request’s `withdraw` action for an advance approval even before binding. Use the [same service](consent-protocol.md) for direct grants with separate create authority. Suppression through verified recovery remains available after loss. |
| `GET /me/profile/activity`, `POST /me/profile/corrections` | Owner-visible history and routed correction for proofed values. A verifier authenticates separately to approve the exact revision. |
| `POST /profile-requests/{id}/presentations` | Only a named relying-service principal bound to a live subject, context and purpose. Short-lived authorized view, never whole-person search. Staff use the existing pass-specific route for current images and the separately guarded [comparison routes](operator-history.md) for history. |

**One-time disclosure.** An [advance decision](pass-sharing.md) stays dormant until it can bind to its one permitted transaction. Authorize one exact field set for one recipient, relationship generation, purpose and transaction. Give it a separate grant with fresh approval from the beneficiary or authorized delegate. The online writer rechecks that scope and the pinned field versions, then atomically consumes the grant and records the authorized result reference in `profile_access_events` before returning any field. A concurrent request with another key loses. A matching retry by the same principal returns status only. A lost response cannot prove that the fields were displayed or compared. Require fresh authorization to release the values again. A fresh authorization cannot bypass a previous refusal. No refresh, history, subscription, offline copy or automatic renewal. Retain the spent marker until the grant cannot be accepted again.

Base the sensitive guard on `platform/auth.ts:requireStrictSession` and `platform/sign-in-guard.ts:assertStepUp`, with explicit route metadata. Require the acting person’s own sign-in (`oidc` on main) and stable account binding. A delegate signs in to their own account. Check their authority separately. `src/shared/sign-in.ts:isStrongAmr` also accepts break-glass, so check the method explicitly. Exclude tenant SSO, staff PINs, break-glass, API keys and native scanner sessions. Keep `src/shared/contracts/app-session-routes.ts:APP_ALLOWED_ROUTES` closed. On phones open the account in a trusted personal browser or separately scoped holder app. Existing email-only holders retain pass access and can link a stronger personal sign-in with proof of both accounts before enabling shared identity.

This synthetic request for Gym B carries the authenticated tenant and mode outside the body. The issuer identifies its own issued pass, reviewed policy version and scoped subject alias. The service derives the permitted presentations. During private review, a beneficiary who controls the cards can narrow the grant to named assignments. Keep that list private. A delegate without inventory rights cannot select another person’s cards. The server checks that each field’s `required` value matches the pinned group and derives `askAt` from the release. The service resolves supported field codes, checks purpose, minimization, allowed destinations and a maximum lifetime. An acceptance signs the final field set and binds it to that recipient. The issuer does not learn whether another issuer made a similar request.

```json
{
  "kind": "pass",
  "passId": "019d6567-2020-7123-8000-000000000054",
  "policyId": "019d6567-2020-7123-8000-000000000055",
  "policyVersion": 3,
  "subjectId": "019d6567-2020-7123-8000-000000000051",
  "relationshipId": "019d6567-2020-7123-8000-000000000053",
  "relationshipGeneration": 2,
  "audienceId": "019d6567-2020-7123-8000-000000000052",
  "purpose": "staffed_entry",
  "fields": [
    {"field":"portrait","required":true,"assurance":"self"}
  ],
  "destinations":["staff_display"],
  "followUpdates":true,
  "historyFields":["portrait"],
  "offlineSeconds":0,
  "expiresAt":1830297600000
}
```

The request above covers the portrait only. A gym that would also like a full name issues a separate optional request against its own approved policy, with `fields: [{field: 'full_name', required: false, assurance: 'self'}]` and `historyFields: []`. Omitting it cannot block entry. [Manage sharing](customer-consent.md) shows both when the holder has accepted both. Allow separate withdrawal. A single **Stop sharing** action covering both requires a review of exactly which grants will end. Historical names require a separate explicit permission.

## Propagation and races

1. **Stage privately.** Authenticate and rate-limit. Use a route-specific body limit, for example a maximum 1,000,000-byte binary PNG for a 270 × 270 image. Bound decoded resources, parse and re-encode with a maintained decoder, discard metadata, validate and digest. Store encrypted bytes under a fresh random R2 key in a private namespace. Expire abandoned staging within a day. Never fetch arbitrary image URLs.
2. **Commit once.** Compare the profile revision, account state and expected previous media. In one D1 grant activate the new version, advance field and profile epochs, invalidate superseded approvals, insert restricted audit and enqueue work by reference through a durable change record. No per-tenant write is required to make the new central value authoritative. R2 and D1 are separate. Do not publish before durable upload and the successful compare-and-set.
3. **Resolve live.** Each access verifies account state, link, recipient, beneficiary, field grant, purpose, scope, current assurance, pass status, staff role and epoch. Recheck after opening bytes. A signed URL alone is insufficient. An authorization-relevant photo check must be bound to that revision at commit. Stop or repeat the check on change. An unrelated photo change cannot affect a ticket that requests no photo.
4. **Propagate.** Page active subscriptions through `modules/people/jobs.ts`, the [existing job system](backend-integration.md) and a repair sweep. Coalesce updates per destination. Re-resolve current links on delivery and again in the destination grant. Send a scoped invalidation, never PII in a webhook. On version 9 arriving before 8 keep 9. A delayed publish must not undo a newer revocation. Use an idempotent recipient operation and per-destination monotonic revision through retries and dead letters. [Queues can deliver a message multiple times](https://developers.cloudflare.com/queues/reference/delivery-guarantees/).
5. **Measure separately.** A fresh online read sees the new version after the authoritative commit. Use [immediate read and refresh](operator-history.md) for first-party live displays. Target p95 under one minute only for materialized secondary copies and record pending, rejected and superseded separately. Expire display access at the earlier of screen change, session loss or a proposed 15 seconds. Cap explicit offline portrait authorization at 15 minutes or the shorter policy limit. No offline use for a must-be-current image. Record the last acknowledged external revision, never infer device refresh from push submission.
6. **Withdraw or transfer.** Disable future resolution first, advance authorization epochs, cancel stale work, notify subscribers to remove copies, expire related offline grants and track acknowledgments. On transfer detach the source and derivative before any new holder can fetch a pass. Require the new beneficiary's own grant. A lost card only revokes the affected credential. A profile edit does not revoke unrelated memberships. Retain only legally required restricted evidence. Purge obsolete objects after all authorized references and holds close. Reconcile missing objects and dangling leases.

## Repository integration and acceptance

Paths below refer to the [fetched main revision](existing-system.md). These changes are proposals.

| Existing code | Required integration |
| --- | --- |
| `migrations/0001_platform.sql`, `src/worker/modules/auth/repo.ts:{insertUserStmt,insertUser}`, `me/service-account.ts:listMyEmails` | Create a profile for the winning user row, including sign-in races where the insert is ignored. Link providers and verified emails to that account. Do not let issuer directory sync silently replace personal data. |
| `src/web/portal/account-page.tsx:AccountPage`, `account-emails.tsx`, `privacy/my-requests-card.tsx`, `api.ts` | Add personal details, consent inbox, destination preview and delivery state to the shared account shell. Cover both `/account` and `/admin/account` without any tenant-admin elevation. |
| `migrations/0021_scan_member_photos.sql:member_photos`, `passes/member-photo.ts:{putMemberPhoto,updateMemberPhoto,deleteMemberPhoto}`, `scan/photo-capture.ts:captureDeskPhoto` | Today's photo is one private R2 image per pass. Keep existing issuer-owned images independent. A linked field must use the canonical record. Offer a desk capture to the owner as a proposed correction only. No last-writer-wins propagation from a desk or `passes/photo-import.ts`. |
| `scan/member-photo.ts:{photoPolicyForResolved,photoPolicyAllowed,photoGrantUrl}`, `identify-project.ts:holderOf`, `live-photo-delivery.ts:prepareLivePhoto` | Add profile and recipient version checks to output grants and rechecks. Resolve using the actual beneficiary, never the purchaser by default. Keep staff display, private monitor, public display and customer-facing screen permissions independent. |
| `passes/member-photo-service-save.ts:saveMemberPhoto`, `repo-member-photo-grant.ts:replaceMemberPhotoGranted`, `member-photo-service-metadata.ts:memberPhotoWalletSupported` | For explicitly subscribed copies use a narrowly authorized projection writer with image, pass ownership and consent guards. Preserve staging, publish, compensation and retention. Keep derivatives in separately scoped objects. Generic passes and event tickets without strip artwork have the existing wallet style path. |
| `holders/service.ts:runAttachHookA`, `service-remove.ts:removePassFromUser`, `passes/repo-credential-transfer-assets.ts:transferAssetRetirement`, `identity-move-state.ts:{stageFiles,writeRows}` | Explicitly stop the old subscription even on attachment or unlink without rotation. Do not let an identity move copy a stale projection. New IDs, new recipient, new consent. |
| `src/shared/contracts/passes.ts:FieldSourceSchema`, `passes/repo-map.ts:FieldSources`, `connection-passes.ts:mappedFields`, `import-apply.ts:applyChunk`, `service.ts:updatePass` | Coordinate a profile-source variant for approved template fields. Existing manual, connection and import fields keep their ownership until explicit conversion. Reject a conflicting update to a profile view and offer the owner a correction request. |
| `me/service.ts:toPass`, `src/web/portal/pass-view.ts:toView`, `public/service.ts:{passImages,openPublicAsset}`, `public/pass-art-view.ts:composedArt`, `prints/pdf-images.ts:loadPhoto` | Use an authenticated image endpoint for personal views. The current included thumbnail can be available through a bearer link. Staff printing can use a photo excluded from a wallet pass. Do not store a staff-only portrait in that path. Separate permission to print and permission to publish artwork. |
| `passes/builder.ts:buildArtifact`, `passes/publish-flow-complete.ts:completePublishAttempt`, `delivery/issuance-intent.ts:dispatchSafely`, `delivery/push.ts:deliverPush`, `apple/routes.ts` | For explicitly permitted display fields publish a new authorized pass revision, nudge registered devices and serve the signed update through [Apple's update service](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes). If the same artifact is exposed to other channels, withhold the field until those channels are also approved or separated. |
| `0037_wallet_providers.sql`, `wallet-providers/repo-offers.ts:walletOfferSnapshotCurrent`, `repo-instance-proof.ts:walletInstanceProofSql`, `sync.ts:drainWalletProviderSync` | Included photos can invalidate provider eligibility even though a dirty trigger ran. Keep Google and Samsung photo delivery blocked until provider support, artifact separation, privacy and update/removal contracts are verified. A name-only authorized change can follow an eligible provider's existing sync. |
| `scan/roster.ts:entriesOf`, `src/shared/pass-offline.ts`, `modules/data-requests/{service-holder,erasure-plan,repo-erase}.ts`, `retention/photo-keys.ts:settlePhotoObjects` | Keep the ordinary roster and cached pass HTML free of new identifiers and private photos. Tenant requests remain scoped. Add separate account export, correction and erasure including accounts with no passes. Clean up authorized derivatives and block delayed work after deletion. |

**Acceptance.** Test simultaneous account creation, disabled account, tenant test/live crossing, child versus purchasing parent, two different grants for one photograph, single-use consent replay, verification of an obsolete image, revoked grant during R2 open, withdrawal while publishing, consent revoked and re-created, an out-of-order webhook, changed Wallet support, old portal cache, a print request without permission, interrupted transfer and a snapshot after expiry. Check that all permitted current views converge, no ineligible channel receives the value and the original issuer's audit history remains accurate. Extend `passes/member-photo-{race,grant,lineage,publish-failure}.test.ts`, `scan/live-photo-open-races.test.ts`, `scan/member-photo-role.test.ts` and `src/web/portal/account-page.test.tsx`.
