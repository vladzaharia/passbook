# Sharing on an issued pass

**Start with the pass.** Arc Fitness issues day pass DAY-0271. It can ask the beneficiary for a name, age range and city for eligibility. Alex can review that request under **My passes → Day pass → Sharing**, with or without a physical card. Account can show the same request. A card shows which passes it can present and the permissions that would apply through it.

![The private Day pass page shows an Arc Fitness pass, a request for one view and two linked physical cards.](consent/pass-detail.png)

## Where the permission belongs

```mermaid
flowchart TB
  A[Account] --> P[Current personal details]
  C[Launch day 4821] --> D[Arc day pass]
  C --> G[Gym membership pass]
  C --> L[Library card pass]
  B[Buddy 6672] --> D
  B --> G
  D --> R[Arc: one view]
  G --> S[Gym: enrolled staff]
  L --> T[Library: name and email]
  P -. authorized outputs .-> R
  P -. authorized outputs .-> S
  P -. authorized outputs .-> T
```

| Question | Record that answers it |
| --- | --- |
| Which benefit is being used? | One issued `passes.id` per line of the action, selected by the [existing resolution path and its extension](credential-selection.md). A membership pass can supply more than one right. |
| Who is using it? | The current beneficiary of that pass or beneficiary slot. This may differ from the account that paid, the holder, the person carrying a loan or a verified guardian acting for them. |
| May this card or Wallet present it here? | A valid binding, current evidence and channel policy. The tag, Wallet artifact, pass barcode and printed number convey no permission to read personal fields. |
| May this recipient see this answer? | An exact request and affirmative grant for this pass, beneficiary assignment, use, audience, delivery method, period and fields. A verified presenter must still meet the required assurance. |
| What does staff entering facts on card 4821 mean? | A separate, encrypted issuer record for this pass, beneficiary and assignment of 4821. No access to Person, no tag write and no effect on the linked Buddy card. |

A membership program can publish default questions. Every issued membership gets its own decisions. A shared family plan defines separate beneficiary slots. Two passes from the same template, two seats, a day pass and a monthly pass, or a staff credential and a customer pass never share an affirmative decision implicitly. An issuer requesting a group of permissions must show each pass and purpose and store each outcome separately. A renewal that creates a different pass ID requires its own permission.

A pre-issue questionnaire can collect the applicant’s answers under an enrollment-specific notice. Until the pass exists it can neither disclose the private profile at the gate nor create continuing rights. Prefer issuing a pending pass first when eligibility needs profile data. For a genuinely independent purpose such as presenting a standalone identity credential, authorize that named operation separately. Neither exception can be substituted at an admission endpoint. A walk-in, guest code or waiver alone cannot acquire a central profile.

## From template to tap

The following existing paths are relative to `src/` at `aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1`. Additions are proposed.

| Point | Existing path | Proposed responsibility |
| --- | --- | --- |
| Author | `passkit/types.ts:TemplateManifest.scan, ScanManifest` and `passkit/template/scan.ts:scanIssues` | Let an approved release reference immutable `profile_check_policies` by tenant-local ID and version for a named action. Validate recipient, reason, site limits, field codes, proof levels and alternatives. A template can require a check. It cannot supply a decision or access an arbitrary field. |
| Issue | `worker/modules/passes/routes-write.ts` → `create.ts:createPassIdempotent, createPassRow` → `create-release.ts:resolveCreateRelease` → `create-row.ts:createPassRowWithRelease` | Derive the required policies from the reviewed release. Snapshot their identities on the issued pass. Never encode a policy answer or request token into template assets, pass JSON, tags, printed codes or Wallet metadata. |
| Commit | `passes/repo-write.ts:insertPass` → `repo-write-insert-statement.ts:attachableOwner`, `create-grant.ts:createGrant`, `create-records.ts:addCreateStatements` and `grantPassInsert` | Write the policy links in the winning grant. Check the same release revision. A duplicate create returns the same pass and links. An unclaimed pass can have a policy without a person. Opening a private relationship requires a separately established beneficiary. |
| Bind | `scan/tags-bind.ts:bindOnScanner`, `scan/repo-tags-resolve.ts:tagPassIds` | Keep pass and user bindings. The latter can lead to multiple passes. Binding a new card cannot add an issuer to a person's sharing list. No multiplication of grants by card count. |
| Resolve | `scan/resolve-tag.ts:resolveTag, actTag`, `evaluate-tag.ts:planTagReads`, `tag-choose.ts:chooseTagPass` | Authorization to search precedes selection. Select eligible rights and confirm ambiguous uses first. No request, field lookup or prompt for a candidate under consideration. Replace the bounded eight-candidate, four-evaluation search as described in [selection](credential-selection.md). |
| Check | `scan/template-read-snapshot.ts:resolveCandidateReadTemplates` and `accepted.ts:gatherLayers` | Use the selected pass and actual action. Retain current channel restrictions alongside the pinned policy. Active safety changes can block. A newer release cannot broaden an older grant, suppress a declined check or manufacture consent. Missing versions stop the affected action. |
| Record | `scan/scan-write-grant.ts:scanWriteGrant` and `act-check-in-grant.ts:openCheckInGrant` | Extend `i.checks` alongside `scanPassChecks` and `tagBindingCheck`. Recheck every selected line's current owner, beneficiary, validity, credential and binding state, policy, grant, result and time. Spend each check result in the same guarded admission batch. Preserve existing authority and capacity guards. |

**Keep the fast path short.** Read the check requirement with the selected pass. A versioned policy set known to be empty adds no Person query and no extra radio exchanges. Distinguish “none required” from “policy unavailable”. On a match with a current subscription, fetch only permitted outputs when actually required. The [venue budget](venue-speed.md) measures plain admissions separately from staffed checks and first-time decisions.

A party of two may consume one membership entry and one guest allowance in one [admission](party-admission.md). If only the member must show a portrait, check it once. If each person needs a separate age predicate, obtain both results independently. A missing result leaves both places and units uncommitted. Offer an explicit smaller party with a new decision. Never substitute another qualifying paid ticket because someone declined.

## Beneficiary continuity

**Observed.** `holders/service-attach.ts:attachWaitingPassesForEmail` calls `holders/service.ts:runAttachHookA`. `passes/credential-link.ts:linkVerifiedAttach` and the `unlinkOwner` path for `unlinkSelfRemove` and `unlinkInactiveOrg` can change the owner without rotating the bearer credential. The `pass_credential_transfer_required` trigger in `migrations/0591_scan_code_digest.sql` permits specific verified link and block-protected unlink transitions. See `holders/{attach-unchanged,self-remove-unchanged,self-remove-inactive-org}.test.ts`.

The tuple of pass, owner and credential generation can therefore recur. Conversely `passes/repo-credential-transfer.ts:startTransferBatch` can invalidate a generation before `repo-credential-transfer-finish.ts:finishTransferBatch` updates the pass. A routine code replacement can keep the same beneficiary.

**Proposed.** Use the existing pass as the resource. Extend the private [relationship and grant tables](database.md). Separate these three counters.

| Counter | Who advances it | What becomes stale |
| --- | --- | --- |
| `passes.credential_generation`, existing | Existing credential replacement and transfer logic | Old codes, evidence and pass bindings that pin that generation |
| `passes.owner_generation`, new | Initialize to 1 even for unowned stock. Advance on every actual owner or holder transition, including unlink, reattach, or change to or from null. | Prior custody snapshots on bindings, attempts, invitations, allocations that require custody and pass projections. Outstanding money remains reserved until reconciled. |
| Relationship generation, new | Advance independently for each actual beneficiary slot on assignment, end or replacement. | Disclosure, pending decisions and comparison rights for the old beneficiary. A sibling cannot inherit them. |

Cover `passes/credential-link.ts:linkVerifiedAttach, unlinkOwner` and `repo-credential-transfer-finish.ts:finishTransferBatch`. Use a database-enforced monotonic increment on changes to `owner_user_id` or `holder_email` in the same transaction. Advance once per row transition when both change. A bearer issue and return with unchanged null owner still have a distinct assignment generation. Prevent decrement, reuse and stale writes. Initialize legacy rows in a fenced cutover and invalidate old unversioned snapshots before enabling disclosure. Old writers must not create new permissions.

| Record | Required constraints and indexes |
| --- | --- |
| `pass_profile_policies` | Scoped FK to `passes` and to the immutable policy version. Include release reference, action, purpose family, required flag, effective time, retirement time and version. Unique active row per (org, mode, pass, action, family). Index by policy and pass. Replacing one advances the pass policy epoch. |
| `profile_relationships` for `kind='pass'` | Require the scoped pass FK, stable beneficiary slot, current scoped subject link, scoped alias, positive generation, start and optional end. Unique open row per (org, mode, pass, slot). Unique (org, mode, pass, slot, generation). Preserve closed rows for retained evidence. Never expose the prior subject or its alias to a successor. |
| `profile_requests`, `disclosure_consents` | Reference the exact private relationship row and approved pass policy with matching tenant, mode, pass, version and action. This also applies to a direct grant with no originating request. Check the recipient, purpose and end. Distinct IDs for requests, decisions and actual uses. One display budget across all presentations of one one-time request. |
| `profile_check_scopes` | A pass scope pins the relationship and policy. A presentation scope adds the channel and actual binding or verified pass credential. Materialize only when needed. A card-local record requires the specific assignment and binding versions. |
| `profile_grant_presentations` and `profile_grant_cards` | One mode per grant revision and channel. A named set requires one or more eligible child rows on activation. Closing a binding disables its entry. No eligible child means no access. Never widen to a whole channel. |

Keep a monotonically increasing generation per pass and beneficiary slot even after old records are purged. Use a scoped high-water row or retained epoch on that resource. In the same guarded write as unlink, reassignment or change of beneficiary, close the current relationship, advance the generation and invalidate dependent requests, deliveries, field grants and review attempts. Do this even if the account later returns. During a pending transfer freeze disclosure. A canceled or completed operation may preserve a subscription only on proof that the same open relationship continued throughout. Require fresh presentation evidence after any credential change.

A transfer to another owner always closes the old grants. Owner changes fence every slot on that pass. A change of a single dependent without a change of owner affects only their slot. A same-pass renewal within the original time and scope can continue. It cannot lengthen the permission. A change of audience or purpose needs an explicit decision. An authenticated refusal can still suppress an equivalent solicitation to the same person after replacement. Suppression conveys no information to a different beneficiary. See [precedence and races](consent-protocol.md).

## Private portal integration

The signed-in pass page and the public pass share rendering code. Mount sharing in the private details slot. A public pass link, a listed item, a visible tag or a cached pass image must never be enough to open the request.

| Existing seam | Proposed behavior |
| --- | --- |
| `src/web/portal/pass-detail-page.tsx:PassDetailPage, Detail, fromList` | Add `pass-sharing-card.tsx` in the authorized `details` slot beside `TagsCard`. Use it in full and panel views. Fetch fresh authority after the list seed. Leave `holder-pass-view.tsx:HolderPassView` safe for public `/p`. Keep private data out of shared pass serialization. |
| `src/web/portal/{account-page,tags-card}.tsx`, `api.ts:myPassesKey, myPassQuery` | Reuse the same pass review from Account and filtered card rows. Clear private queries on account, session, delegation, pass or assignment changes. No persistent query cache. Keep organization tag reporting distinct from platform-wide suspension. |
| `src/worker/modules/me/{routes,service}.ts:listMyPasses, getMyPass, ownedRow`, `repo.ts:getMyPassListed, getMyPass` | `LISTED` includes certain ended waiting passes. `OWNED` excludes pending transfer, deletion and test-data quarantine. Verify current control or delegation, active pass and actual beneficiary in addition to the listing. An ended record can expose only a separately authorized private receipt. |
| `me/repo-tags.ts:tagsByPass`, `src/shared/contracts/me.ts:MyPassSchema, MyTagSchema` | Today the list includes active pass or user tags and limited lost-tag history. A user tag can appear on several passes. Retain the current DTO. Project eligible card rows through the private service, never by rearranging these client-side tags. |
| `src/worker/modules/me/routes-profile.ts` → `people/service.ts` → `people/repo-sharing.ts` (proposed) | [Private endpoints](consent-protocol.md) for the authorized beneficiary or explicit delegate. Inventory is owner-only. Resolve audience and scope on the server. Use fixed output types, cursor pagination and private no-store responses. No owner inventory, preference, permission or preview in partner webhooks or issuance SDKs. |

**Families and delegates.** Keep `LISTED` and `OWNED` unchanged. Load authorized beneficiary choices from the personal sharing inbox, separately from pass details. When two slots match, show only those the actor may act for. Require explicit choice before showing any value. A short alias may distinguish two tickets. It cannot establish guardianship. Require an active delegation covering this specific beneficiary, resource, action and requested field set. A person able to view a request might lack authority to accept it.

For a non-owner acting for a beneficiary, open the scoped sharing route from the private inbox. Never grant ordinary `/passes/{id}` access or infer management rights from the payer. Resolve exactly one matching relationship. Pin its generation to preview, decision and withdrawal. Require fresh context after a change. Omit `linkedCards` unless the viewer independently controls the inventory. Separate per-owner card filters cannot enumerate another holder's account.

Use separate rights for listing the request, previewing values, accepting, declining, granting directly and withdrawing. To accept, require a permitted preview and the confirmed snapshot. A withdrawal needs no preview of personal values. Check the actor, beneficiary, relationship generation, purpose, audience, outputs and delegation revision again at commit. Neither a staff role nor the ability to edit a card preference authorizes a decision.

Bind a delegated grant to its authority record. Cap it at the delegation’s expiry and check for revocation on each release or delivery. Require an online decision for delegated disclosures. Exclude them from venue leases and offline caches. Revocation blocks pending work and future disclosure under that delegation. Keep lawful receipts and previous refusals or withdrawals effective. A new delegation cannot revive an old grant. The beneficiary retains the right to stop sharing.

Proposed private account projection. Counts are distinct presentable issued passes in the viewer's scope. A card without a permission can still have a count. Counts reveal no organization to another issuer.

```ts
const CardRow = z.strictObject({
  assignmentId: IdSchema,
  label: PlainLineSchema(64),
  suffix: z.string().regex(/^[0-9]{4}$/),
  primary: z.boolean(),
  passCount: z.number().int().nonnegative(),
})
const PassSharing = z.strictObject({
  passId: IdSchema,
  relationshipId: IdSchema,
  relationshipGeneration: z.number().int().positive(),
  linkedCards: z.array(CardRow).optional(),
  requests: z.array(IdSchema),
  grants: z.array(IdSchema),
})
const BeneficiaryChoice = z.strictObject({
  relationshipId: IdSchema,
  relationshipGeneration: z.number().int().positive(),
  label: PlainLineSchema(64),
})
const PrivateSharingView = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('choose'), choices: z.array(BeneficiaryChoice).min(2) }),
  z.strictObject({ step: z.literal('view'), sharing: PassSharing }),
])
type PassSharingView = z.infer<typeof PrivateSharingView>
```

The view is one page for one beneficiary. The chooser contains neither private field values nor inventory. Use account-local opaque IDs in account responses and separately generated organization aliases on issuer routes. The shared-screen summary never contains these account references. A signed-in viewer sees only the relevant rows. Requests or grants may be opened through separately authorized operations. The server looks up the pass again on every action. A client-supplied label, boolean or generation cannot elevate authority.

### Card order and replacement

- Show one preferred registered card first, then compact rows. Sort others by most recent assignment, with a stable ID tie-break. If no preference exists, offer **Make primary** on eligible rows without silently selecting one. A check mark indicates the active card filter. The star indicates the account preference.
- Store at most one row in private `person_card_preferences` per person, with a composite owner/assignment FK to `carrier_assignments`, assignment generation and revision. The assignment must be active, registered and owned by this person. Use a nullable reference and retain an increasing revision on clear. On loss, return, expiry, reassignment or suspension, suppress the preference immediately and clear it in the same lifecycle grant where possible. Ignore a stale row on every read. Never auto-promote a replacement.
- Card 4821 and 6672 can both present the gym pass. A specific two-card permission applies on those two cards alone. If 4821 is lost, only 6672 remains eligible. A replacement 9903 needs a new inclusion. A separately approved pass permission for all qualifying presentations can continue across eligible channels within its stated terms. The pass policy, current beneficiary and binding must still match.
- A pass without physical cards can have a private request and a permission for an approved Wallet or other channel. A card without eligible passes has no invitations. An anonymous bearer cannot open any account view. Changing Primary is a display preference only. It cannot select a pass, extend a grant, change a default funding source or replace a transaction credential.

### Why this scope

Card-wide consent would transfer one issuer's use to unrelated passes and make replacement destructive. A profile-wide organization grant would mix staff, family and customer roles. A separate consent per tap would add prompts to repeat visits and create inconsistent duplicate decisions across devices. Use a scoped pass permission, narrow it by presentation when needed, and keep a separate [desk record](staff-exceptions.md) for manual card-only details. Revisit broader program-level permissions only if the owner can see and approve the exact covered resources and their changes.
