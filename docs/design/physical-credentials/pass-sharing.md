# Sharing on an issued pass

**Start with the pass.** Arc Fitness issues day pass DAY-0271. It can ask the beneficiary for a name, age range and city for eligibility. Alex can review that request under **My passes → Day pass → Sharing**, with or without a physical card. Account can show the same request. A card shows which passes it can present and the permissions that would apply through it.

![The private Day pass page shows an Arc Fitness pass, a request for one view and two linked physical cards.](consent/pass-detail.png)

## Required or optional, at addition or first scan

Configure each request independently on the pass template. **Sharing** controls what happens without the information. **Ask** controls when the customer first sees the question. Both settings travel with the reviewed policy on the issued pass. A scanner operator cannot change either one.

![Arc Fitness template settings. Day pass eligibility is required when added. A visit receipt is optional at first scan.](consent/timing.png)

| Sharing | When added | At first scan |
| --- | --- | --- |
| **Required** | Offer the check as soon as the beneficiary adds the issued pass. Keep it in My passes even if the customer leaves. Show any unfinished requirement before they try to use that benefit. | Show what will be needed on the pass. Allow early review. On the first eligible presentation, resolve the requirement before committing the action. |
| **Optional** | Show a separate choice with no selection. The customer can leave immediately. Silence, a missing value or Decline never delays adding or using the pass. | After the first successful qualifying action, offer the extra service once in the private account. On [assisted devices](customer-consent.md) the customer can also ask for it before leaving. Keep the lane clear. No offer after failed entry or canceled selection. |

**Recommended default.** Existing passes request nothing. For a new request use **Optional · When added**. Choose **Required · When added** for necessary eligibility checks at busy venues. Use **At first scan** where the customer or the specific service is first known at presentation. Show the requirement, timing, alternatives and any cost consequence before purchase in all cases. First scan determines when to ask, never when to reveal an undisclosed condition of sale.

**Required means the check must be satisfied for the named action.** A customer can always decline sharing. Offer the approved manual path, a staff waiver where permitted, or the disclosed alternative or remedy if eligibility cannot be established. Never turn this into a required acceptance of optional processing. For example, the receipt’s Required choice is unavailable. Enforce this again when publishing the policy. Review necessity, lawful basis and whether a genuine choice is possible with privacy counsel in each market. Where applicable, see [GDPR Articles 6 and 7, particularly Article 7(4)](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/) and the [EDPB consent guidelines](https://www.edpb.europa.eu/documents/guideline/guidelines-052020-on-consent-under-regulation-2016679_en). A compulsory legal notice or contract term uses its own reviewed process.

### When Alex adds the pass

![Two independent choices when adding the Arc day pass.](consent/when-added.png) ![One eligibility view authorized. The receipt was declined and the email stays private.](consent/added.png)

Here both questions are configured for addition. Alex accepts a single eligibility view and declines the receipt. One approval, one refusal, no display to staff yet, no admission and no email. The pass is on the account. Either eligible card can present it under the agreed terms. Closing the page with the receipt untouched gives the same entry behavior and records no refusal.

**When added** is the first verified enrollment of this beneficiary on this issued pass. A signed-in claim can open the questions inline. For an automatically attached pass, create the invitation and show it at the first authenticated encounter. Show only a generic link to private review on public surfaces. No approval follows from paying, opening a join link, matching an email, downloading Wallet files, registering a device, attaching another NFC tag or switching the primary card.

### When Alex waits until the first scan

![The added pass previews two checks for first use.](consent/first-use.png) ![Eligibility at the first eligible scan.](consent/scanner.png) ![After successful entry the private account offers an optional receipt.](consent/receipt.png)

Here both questions are configured for first use. The pass can preview the requirements and offer **Review** without interrupting addition. Alex can finish early. If still pending, the staffed scanner or Lobby shows the required check only after selecting the pass. A private confirmation and any human review happen before entry. After success, offer a receipt in the account. Declining it changes no scan, occupancy count or eligibility result.

A first scan is specific to a beneficiary, action and approved purpose. A read during enrollment, an unchosen candidate, a price inquiry, an ineligible ticket, an inspection for a different purpose or a bounced read cannot start the clock. A gate without a customer screen routes unresolved required checks to private review or an attended lane. A phone-free attendee can use the desk. Omit an optional service if its customer cannot be authenticated safely.

### One question across devices

- **Already covered.** Apply only the matching permission while valid. A one-view request made in advance reserves no capacity and exposes no data until the qualifying visit. An approved standing check can cover future visits under its stated terms.
- **Unanswered.** Keep one pending request. Return to it from the pass. At use, resume an unanswered required check or offer an attended path. A closed optional prompt remains available privately without an automatic repeat. Timeout never means Decline.
- **Declined or withdrawn.** A required check goes directly to the [desk or manager](staff-exceptions.md). An optional check disappears from automatic prompts. Permit a customer to reopen an optional choice deliberately under current terms. No staff intervention or automatic reopening. An issuer cannot turn a prior optional refusal into a required request by changing a flag.
- **New terms or person.** Never carry a grant to a new beneficiary or a materially broader use. Preserve the refusal rules for the original person. Replacing media or changing timing alone cannot reset a decision. A newly necessary requirement on existing stock needs an explicit migration with notice, review and an alternative.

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

## Trigger and decision contract

Represent each independently decidable group with its own policy reference. Expose the issuer settings in the template draft under **Detail sharing**. Use `src/web/ui/{page-header,card-base,key-value,segmented-control}.tsx`, following `src/web/admin/templates/designer/scan/scan-fields.tsx:ScanRoleField` for the labeled two-way choice. Add a proposed `designer/scan/profile-checks.tsx` and `src/shared/designer-ops/apply-profile-checks.ts`. Preview the specific customer question with synthetic data. Save and publish through the template review flow. Deny publication for an unapproved purpose, optional-only use marked required, conflicting policy, unsafe reader target or absent required alternative.

Proposed `src/shared/contracts/profile-sharing.ts`. Each policy version fixes the allowed requirement and timing choices, the named action, purpose, outputs, recipient and term. The stored release selection must be among them. The account projection below distinguishes an upcoming question from an answer. A client can never set its own timing or requirement on a decision.

```ts
const PassCheck = z.strictObject({
  policyId: IdSchema,
  policyVersion: z.number().int().positive(),
  required: z.boolean(),
  askAt: z.enum(['when_added', 'first_scan']),
})
const PassQuestion = PassCheck.extend({
  requestId: IdSchema,
  state: z.enum(['upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired']),
  next: z.enum(['review', 'desk', 'manage', 'details', 'none']),
})
```

Two published requests for DAY-0271. The eligibility decision is due at addition and the receipt only after entry. The [screen proofs](consent/screens.pdf) also show both policies at each time for comparison.

```json
[
  {"policyId":"019d6567-2020-7123-8000-000000000081","policyVersion":2,"required":true,"askAt":"when_added"},
  {"policyId":"019d6567-2020-7123-8000-000000000082","policyVersion":1,"required":false,"askAt":"first_scan"}
]
```

Each group has an independent request ID, preview, terms digest, choice, withdrawal and expiry. Include both settings in the notice and snapshot. A name or address on the underlying ticket cannot authorize its reuse. Split even a single optional output from a required set. For multiple required groups, check all for the chosen action. Never offer an “accept all” default. Scope button names to their group for screen readers, such as **Decline visit receipt**.

| Transition | Writer and effect |
| --- | --- |
| Beneficiary linked | In the protected relationship write, pin the published policies and initialize one request per applicable pass scope. A `when_added` request is pending. A `first_scan` request is upcoming and can be opened privately. Keep this distinct from delivery and pass validity. |
| First eligible scan | Recheck the selected action and scope at the authoritative writer. For required questions, conditionally advance upcoming to pending. Reuse the same open request on races, private review or retap. Keep each terminal’s proof and continuation separate. A losing terminal must re-evaluate eligibility. |
| First successful action | Use the winning admission record for optional `first_scan` work. Resolve it asynchronously from the committed record. Require the same policy and beneficiary at event time and at delivery. Use the writer’s first qualifying commit order, never reader wall time or upload order alone. |
| Customer acts | Use [the existing proposed private or shared decision route](consent-protocol.md) with the exact request, notice and expected revision. Only a permitted positive decision can produce a grant. Unanswered, closed, expired, consumed and refused are distinct. A request prevents repeated prompts. It offers no proof that an action took place. |
| Expiry, withdrawal or transfer | Revoke access before any new view or delivery. Retain only permitted receipts and suppression state. Re-evaluate any unresolved requirement. Never send mail to a superseded address or display a replaced portrait under an old approval. |

**Authorize early, release at use.** For the day pass, preview the actual values privately and bind one view to this pass’s next eligible check-in today at the disclosed site, no later than pass expiry. Store an advance decision on `profile_decisions` with the exact field revisions and allowed channels. Before a live visit there is no redeemable view, viewer token, access event or entry. A qualifying transaction under fresh presentation proof atomically binds that decision to one operation and creates its one-time grant. Check all terms again at redemption. A competing gate cannot create another grant. A canceled bound attempt or changed value requires fresh authorization. Never silently move a reserved or spent view to another operation. If no exact future use can be described, defer approval to the visit.

**Stop sharing before arrival.** The private pass shows **Manage** as soon as the customer approves. `POST /me/profile/requests/{id}/decisions` accepts `withdraw` before and after binding. Use the current decision revision and an idempotency key. The decision remains addressable even when no grant exists. Revoke any unused bound grant, cancel work that can still be stopped, advance the decision epoch and apply the corresponding required or optional suppression rule in one write. Recheck that epoch at binding, display, admission and dispatch. If a display already occurred or an external handoff won, preserve the receipt and disclose that fact. Direct grant withdrawal uses the same writer.

**Optional receipt.** The approved purpose allows one delivery by Arc Fitness for one successful visit. Acceptance at addition pins the address revision. The same request may be offered after the visit if configured for first scan. Recheck before enqueue and again before delivery. Bind the delivery to the canonical scan and decision revision. Store a unique delivery intent. Retry with the same provider operation reference where supported. Investigate an unknown outcome before resending. If the visit is reversed before dispatch, cancel. Never use the address for promotions or include it in scanner results. Inability to send mail cannot roll back entry.

## From template to tap

The following existing paths are relative to `src/` at `aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1`. Additions are proposed.

| Point | Existing path | Proposed responsibility |
| --- | --- | --- |
| Author | `passkit/types.ts:TemplateManifest.scan, ScanManifest` and `passkit/template/scan.ts:scanIssues` | Let an approved release reference immutable `profile_check_policies` by tenant-local ID and version for a named action. Validate recipient, reason, site limits, field codes, proof levels and alternatives. A template can require a check. It cannot supply a decision or access an arbitrary field. |
| Issue | `worker/modules/passes/routes-write.ts` → `create.ts:createPassIdempotent, createPassRow` → `create-release.ts:resolveCreateRelease` → `create-row.ts:createPassRowWithRelease` | Derive all required and optional policies from the reviewed release. Snapshot their identities on the issued pass. Never encode a policy answer or request token into template assets, pass JSON, tags, printed codes or Wallet metadata. |
| Commit | `passes/repo-write.ts:insertPass` → `repo-write-insert-statement.ts:attachableOwner`, `create-grant.ts:createGrant`, `create-records.ts:addCreateStatements` and `grantPassInsert` | Write the policy links in the winning grant. Check the same release revision. A duplicate create returns the same pass and links. An unclaimed pass can have a policy without a person. Opening a private relationship requires a separately established beneficiary. |
| Join and add | `worker/modules/join/routes-public.ts:joinPublicRoutes` → `submit.ts:submitJoin` → `issue.ts:createJoinCard` → `passes/create.ts:createPassRow`. Also `join/submit-after.ts:issueForEmail` and `holders/service-attach.ts:attachWaitingPassesForEmail` | Pin the settings through the same issue path. Preserve the duplicate check and private invitation rules. Open review after establishing the actual beneficiary. No private data on public `/j` or `/p`. |
| Present add choices | `web/portal/pass-detail-page.tsx:Detail` → `holder-pass-view.tsx:HolderPassView` and `add/{area.ts:addMode,add-block.tsx:AddBlock}`. `worker/modules/public/download-pass.ts:downloadPass` and `apple/routes.ts` device registration | Mount private choices beside the pass through the detail slot. Keep `onAdd`, QR, download and registration as delivery signals. Both physical and digital-only passes use the same relationship. |
| Bind | `scan/tags-bind.ts:bindOnScanner`, `scan/repo-tags-resolve.ts:tagPassIds` | Keep pass and user bindings. The latter can lead to multiple passes. Binding a new card cannot add an issuer to a person's sharing list. No multiplication of grants by card count. |
| Resolve | `scan/resolve-tag.ts:resolveTag, actTag`, `evaluate-tag.ts:planTagReads`, `tag-choose.ts:chooseTagPass` | Authorization to search precedes selection. Select eligible rights and confirm ambiguous uses first. No request, field lookup or prompt for a candidate under consideration. Replace the bounded eight-candidate, four-evaluation search as described in [selection](credential-selection.md). |
| Check | `scan/template-read-snapshot.ts:resolveCandidateReadTemplates` and `accepted.ts:gatherLayers` | Use the selected pass and actual action. Retain current channel restrictions alongside the pinned policy. Active safety changes can block. A newer release cannot broaden an older grant, suppress a declined check or manufacture consent. Missing versions stop the affected action. |
| Record | `scan/scan-write-grant.ts:scanWriteGrant` and `act-check-in-grant.ts:openCheckInGrant` | Extend `i.checks` alongside `scanPassChecks` and `tagBindingCheck`. Recheck every selected line's current owner, beneficiary, validity, credential and binding state, policy, grant, result and time. Spend each check result in the same guarded admission batch. Preserve existing authority and capacity guards. |

For the visit example, extend `worker/modules/scan/act-check-in.ts:commitCheckIn` → `act-check-in-success.ts:commitCheckInSuccess` → `act-check-in-statements.ts:addCheckInStatements`. The existing `won` checks precede the final outcome. After finalization, in the same winning batch, use `repo-scan-checks.ts:doneOkPredicate` plus the exact qualifying action and entry direction to set the first successful operation and line once on the published base scope. Require the same pass, owner and beneficiary generations and policy. Record opaque presentation channel and binding generations for later restriction checks. A stale or missing optional scope updates zero rows and cannot reverse admission. Exclude exits, held or rejected actions, retries and undo. An undo cancels an unsent receipt and never reopens the first-use prompt.

This works for a gym without an event. `migrations/0041_scan_event_retention_provenance.sql` orders event transitions only. Do not infer first use from that sequence or from which notification arrives first. A delegated writer must return its own ordered, gap-free record for that scope before the cloud opens a first-use offer. If first use cannot be proven across authorities, omit the optional offer. A required check without an authorized decision stays closed.

The proposed `worker/modules/people/jobs.ts` handler joins the successful marker and current approval in `repo-deliveries.ts`. Trigger it after either input arrives. Recover missed work by scanning pending markers and decisions. The [receipt uniqueness constraint](database.md) survives a new request, email address or approval. Link evidence to `profile_deliveries` and use the delivery `Mailer`. No optional decision round trip, per-person query or email send is on the admission path.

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
| `pass_profile_policies` | Scoped FK to `passes` and to the immutable policy version. Include release reference, action, purpose family, `required`, `ask_at`, effective time, retirement time and version. Unique active row per (org, mode, pass, action, family). Index by policy and pass. Replacing one advances the pass policy epoch. |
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
  requests: z.array(PassQuestion),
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
