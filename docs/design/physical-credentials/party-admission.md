# One membership, several admissions

**Decision.** Model the people entering separately from the benefits paying for their entry. A single membership can cover several people. A member can also use a separate guest pass alongside the membership. The operator may combine both in one confirmed transaction when one writer controls every effect. Keep one receipt, one admission for each person and one independently redeemable permission to pass per admission.

**Per person.** Resolve named guest checks independently under [customer consent](customer-consent.md). A sponsor cannot donate their identity or answer for a guest without documented authority. An anonymous guest consumes an allowed unit without creating a Person. A declined required check goes to the desk or [manager on the scanner](on-device-manager.md) before any reservation. If the party changes, re-price the plan, show the new quantity and obtain a fresh confirmation. Keep the customer mirror passive.

## What the scanner shows

![Proposed expanded review on the scanner. Alex already confirmed membership, one included guest visit and guest pass G. Staff can check in three or cancel.](guide/party-review.png) ![Successful scanner result with three independent entry units for Alex, Guest 1 and Guest 2.](guide/party-done.png)

*Left, an attended lane after private holder confirmation. No entry is recorded yet. Right, the response to a successful atomic commit. The images show the result area of the existing handheld scanner.*

Extend `src/web/scan/result/result-sheet.tsx:ResultSheet` and `ui/group-dock.tsx:GroupDock` for the confirmed plan. Open the expanded sheet for review so the last benefit cannot disappear behind the compact height cap. Show a neutral state until the write succeeds. Use `result/group-row.tsx:GroupRow` for the committed result. Retain the normal input bar and existing visual language for an uncertain outcome or refusal. Use anonymous guest labels when no identity check is required. These studies adapt the `bundle` and `bundle-done` fixtures in `src/web/scan/visual-door.tsx`. The existing “more” action stays separate for previously admitted groups.

## What the member sees

At the gym the ordinary button is **Just me**. A second control lets the member select **Bring guests** and a count. Staff can set that count for an attended lane. The customer display shows the consequences before confirmation. An unconfirmed staff selection is insufficient. At an unattended gate allow this only with an authenticated customer selection or an approved customer-facing confirmation device.

| Selection at gym B | Private confirmation | One successful result |
| --- | --- | --- |
| Member alone | No prompt for ordinary included entry | Member visit. No guest effect even if the card stays in the field. |
| Member + 1, independent guest pass G | “Use guest pass G, expires Sunday. Admit 2.” | One membership visit and one distinct pass redemption. G is used. |
| Member + 2, allowance of 3 per month | “Use 2 included guest entries. 1 left this month. Admit 3.” | One member visit, two guest admissions, one conditional subtraction of two from the month's allowance. |
| Member + 2, one included and pass G | “Use 1 included entry and guest pass G. Admit 3.” | All three together or none. Never redeem G without showing it. |
| Already inside, one guest arrives | “Use 1 guest entry. Admit 1.” | New guest visit only, linked to the open sponsor visit. No second member count. Only where later arrivals are allowed. |

Offer a **preconfirmed** route for frequent groups. The signed-in holder chooses the occurrence or visit window, entrance scope, member role, exact benefits and quantities in the portal. Issue a short-lived, single-use reservation of intent bound to holder, credential generation and product revisions. It reserves no place or spendable quantity. Match only at the designated reader scope under explicit group mode, display the count and allow cancellation. Without a confirmed plan, offer the normal solo lane or attended group review. Never turn a saved household size into automatic consumption.

### How the lane receives the plan

1. The portal obtains a private preview from the active writer. After confirmation it calls the proposed `POST /api/v1/me/admission-preselections` with the signed plan and approval, under a strict holder session. The writer stores a short-lived record and returns an opaque `preselectionId`. Require a fresh holder challenge for sensitive benefits. Use an idempotency key. A scoped `DELETE /api/v1/me/admission-preselections/{id}` revokes only an unspent approval and races the same grant as redemption.
2. At the reader, the holder scans a rotating lane QR with their phone. This **separate, labeled pairing action** carries one public lane alias and a signed, expiring single-use challenge. The authenticated phone posts both to `POST /api/v1/me/admission-preselections/{id}/pairings`. With a private terminal, relay the opaque reference and device challenge over the approved holder channel. An ordinary admission camera never accepts a pairing QR as a ticket.
3. The writer checks the holder, scope, credential and reader generation, plan expiry, occurrence and writer generation. Consume the challenge once and atomically disarm the next unconsumed solo intent for this reader. If it is already processing a tap, decline pairing and wait for idle. Arm one group intent, send the count and opaque reference to the authenticated reader and show both sides the armed state. A proposed ceiling is 60 seconds for the plan and 10 seconds for the paired reader window. Never extend a shorter policy or intent timeout.
4. Match the actual proof to the approved credential. Consume the approval exactly once with the complete party, all units and capacity. A stranger’s tap, cancellation, changed plan, writer switch, failure or timeout disarms group mode without admitting anyone. Require card removal and a new explicit intent before another attempt. Never reinterpret the failed presentation as solo. Recover a committed result by transaction ID.
5. Keep plan, lane window and cancellation on the assigned writer. If a hosted portal cannot reach the venue writer, it cannot report a successful pairing or cancellation. Show the unresolved status, allow authenticated local cancellation and require the live state or expiry before a conflicting plan. Use attended local confirmation where the writer supports it. Fully isolated readers with no approved private channel cannot use portal pairing.

Add `src/worker/modules/me/routes-admission-preselections.ts`, `scan/{party-preselection,repo-party-preselection}.ts`, `src/shared/contracts/scan-parties.ts` and the private pairing panel in `src/web/scan/`. The `me` routes validate holder authority. Reader push only signals a change. Fetch the replacement intent through existing authenticated intent guards. No API key or device-only credential may approve on the holder's behalf.

## Define the product before counting

| Product rule | Conserved quantity and reset |
| --- | --- |
| Unlimited member + up to two companions per visit | One open member visit, at most two distinct first-time guest admissions per sponsor visit. Leaving does not reset the limit. Bind the visit to a published service day or session so a quick exit and return cannot renew it. |
| Two guest entries per billing cycle | Distinct guest first entries in the contractual cycle. Use the issuer calendar, time zone and half-open bounds. No device-local date resets. Unused units expire or roll under an explicit rule. |
| Ten shared entries total | One common pool. Member plus two guests consumes three. Never silently convert an unlimited member's own visit into a paid use. |
| Family of four, named | Entitlements scoped to four authorized beneficiaries. Verify the entering members as policy requires. A party of three consumes three places. No anonymous substitution. |
| Four concurrent users | At most four open or unresolved visits under the membership. An observed departure releases a slot, never a metered unit. Set a separate total-entry rule if needed. |
| Standalone sponsored ticket | Distinct transferable pass, seat and state as appropriate. Require a valid sponsor now, sponsor on site throughout, or no sponsor, as explicitly sold. |

A program can impose several limits simultaneously. Define the member's inclusion, permitted guest classes, proof per person, group maximum, overlap of venues, age or waiver checks, re-entry, deadlines, concurrent slots and period budget independently. First use draws all applicable counters. For example, “unlimited member, two companions per visit, four guest entries monthly” permits a party of three and consumes two monthly units. Refuse if any required counter or proof is unavailable. Pool period IDs survive card replacement, membership transfer rules and device changes. A new billing period creates a new row. A late reversal references the old row.

## Select a complete party

1. Resolve the event and scope, sponsor and exact request. Quantity counts **new entrants**, excluding a sponsor already inside. A guest must be covered by an included unit, an eligible distinct pass controlled by this presenter or a separate named beneficiary authorization. Consent to use the member credential alone cannot spend another person's ticket.
2. Apply the [selector](credential-selection.md) to each role. Search every applicable product class, including beneficiaries after the fourth, eighth and thirty-second candidate. Fulfill constraints shared by several roles together. For a bounded party, assign named or restricted rights first and find a feasible minimum-cost matching over the remaining units. Optimize by the published priority classes. Never use one unit twice. A named ticket usable only by one guest beats giving that person the last flexible allowance when another guest needs it.
3. Prefer included coverage, then the requested independent pass. Show alternatives if expiries, beneficiaries, refundability or future use differ. Include a linked sponsor's independent pass only with the required authority. Require an explicit choice for every consequential substitution. If a page is missing or the search exceeds its bound, pend the transaction or move it to the desk.
4. Pin roles, ordered unit references, party size, policy and source versions, sponsor state, waiver receipts, writer generation and displayed terms to one approval. Freeze a digest and short expiry. Recompute under the grant. A changed plan needs a new approval. Two general admission tickets can use the same mechanism without a sponsor.

One tap is possible with a preselected plan or a confirmation after a server-verifiable presentation within its original intent and lifetime. For changed scope, expired proof, per-guest identity checks or card writes after removal, request the required presentations. Cash, rentals and purchases use separate intents. A partially eligible party gets no implicit split.

## Proposed wire behavior

Use the new [credential transaction routes](api-contracts.md). A reader policy must explicitly permit party admission. The new start and signed intent contracts carry `party: PartyRequestSchema.optional()` under that capability. Both ends must enforce the refinement below and reject unknown fields. Existing clients use the unchanged solo or ticket-quantity contract. Ordinary quantity two never infers sponsorship.

```ts
const PartyRequestSchema = z.strictObject({
  member: z.enum(['entering', 'present']),
  guests: z.number().int().min(1).max(10),
  source: z.enum(['included', 'pass', 'mixed', 'choose']),
  preselectionId: UuidV7Schema.optional()
})

type PartyRequest = z.infer<typeof PartyRequestSchema>
function validParty(x: {
  purpose: string, quantity: number, party?: PartyRequest
}) {
  if (!x.party) return true
  const n = x.party.guests + Number(x.party.member === 'entering')
  return x.purpose === 'admission' && x.quantity === n && n <= 10
}
```

The ten-entrant wire bound matches the existing group ceiling. Limit deployments further by the largest atomic plan tested on that writer. `mixed` requires both sources. `choose` authorizes a preview only. The selected concrete plan is signed through the approval continuation. No client names arbitrary pass IDs or supplies remaining counters.

```json
{
  "idempotencyKey": "019d6567-2020-7123-8000-000000000031",
  "readerId": "019d6567-2020-7123-8000-000000000012",
  "purpose": "admission",
  "actionId": "entry",
  "resourceId": "gym-b-session",
  "quantity": 3,
  "party": {"member":"entering","guests":2,"source":"mixed"}
}
```

Return a single plan token per feasible allocation, a private itemized display and a signed continuation. Redeem it with `selection: ["plan_7"]` through `/choices`, with a new step key and a recorded holder approval bound to that token. A change in requested source or headcount outside the signed scope requires a fresh intent. The private holder receipt might read as follows.

```json
{
  "transactionId": "019d6567-2020-7123-8000-000000000032",
  "state": "approved",
  "receiptId": "019d6567-2020-7123-8000-000000000033",
  "admitted": 3,
  "entries": [
    {"ordinal":1,"role":"member","source":"membership"},
    {"ordinal":2,"role":"guest","source":"included"},
    {"ordinal":3,"role":"guest","source":"pass"}
  ],
  "includedRemaining": 0
}
```

The public result says **Admit 3**. The gate receives three separate authenticated, single-use instructions through its controller. The ordinary scan result and a receipt replay cannot drive a relay. A private display may count down “2 remaining” as people cross. Require a staffed count or individual confirmation if passage sensing is unavailable.

## Storage and atomicity

Use the [tenant, composite foreign key and epoch conventions](database.md). New logical rows below extend `program_memberships`, `service_rights`, `credential_transactions`, `credential_effects` and `admission_passages`. The same event or session scope must resolve for every row. For a non-event membership, bind a stable `admission_scopes` row to the location or program and service period. `scope_id` always refers to this record, including for passages. An event occurrence uses the same key type. No synthetic event or synthetic user is needed.

| Record | Required fields and constraints |
| --- | --- |
| `membership_admission_rules` | `membership_id, revision, calendar_id, sponsor_rule, member_cost, visit_guest_max, period_guest_max?, shared_max?, concurrent_max?, allow_late, allow_return, effective_at, ends_at?`. Unique version, one applicable interval per benefit. Distinguish null unlimited and zero unavailable. |
| `membership_allowances` | `membership_id, benefit_ref, period_ref, from_ms, until_ms, issued, used, delegated, revision`. Unique membership/benefit/period independent of policy edits. For a visit ceiling, period is the stable sponsor window, preserved on every exit and return. Each amount nonnegative, `used + delegated ≤ issued`. Never mirror a second spendable count in `service_rights.remaining`. |
| `allowance_allocations` | `allocation_id → right_allocations, allowance_id → membership_allowances, issued, spent, returned`. Unique pair. Index allowance then allocation. Require matching membership and benefit eligibility, the allocation interval inside the period, positive issue and nonnegative `spent + returned ≤ issued`. |
| `admission_preselections` | `scope_id, writer_generation, holder_ref, credential_id, generation, terms_digest, revisions_digest, approval_ref, reader_id?, reader_generation?, challenge_digest?, intent_id?, expires_at, armed_until?, consumed_by?, state`. Unique writer/generation/approval, one armed record per reader and exclusive plan, unique consumed transaction. Scoped single-use challenge and intent. Index expiry. |
| `admission_parties` | `transaction_id, scope_id, membership_id?, sponsor_visit_id?, sponsor_window_id?, rules_revision, terms_digest, approval_ref, writer_generation, entrant_count, preselection_ref?`. Unique transaction and non-null redeemed preselection. Pin one effective set of rules. |
| `admission_units` | `party_id, effect_id, ordinal, role, source, right_id, beneficiary_ref?, sponsor_unit_id?, pass_id?, scan_id?`. Unique party/ordinal and effect. Named beneficiaries, seats and independent tickets have unique active unit claims per occurrence. Anonymous companions receive a random visit-scoped reference. |
| `admission_unit_debits` | `unit_id, allowance_id, quantity, revision, allocation_id?, kind, reverses_id?`. Immutable positive amounts. One original per unit/allowance. Delegated lines require a scoped FK on allocation/allowance to `allowance_allocations`. Compensations reference the original and cannot total more than the debit. Aggregate lines by counter at commit. |
| `admission_visits` | `unit_id, visit_no, scope_id, entry_effect_id, exit_effect_id?, state, counted_from, counted_until?, revision`. One open visit per unit and scope. One open member per membership and scope unless named-multi policy. One observed passage per permission. A return creates a new visit for the same unit. |
| `admission_capacity` | `scope_id, dimension, authority_generation, maximum, committed, delegated, revision`. Unique scope/dimension/generation. Dimensions include simultaneous places, first admissions and membership concurrency as configured. Enforce nonnegative counts and `committed + delegated ≤ maximum`. No counter reset on a writer change. |

**Delegated benefits.** For two guests subject to a visit limit, monthly limit and shared pool, reserve two against each parent in one grant. Increment each parent's `delegated` and issue one two-unit allocation with three links. Refuse a missing parent, an unassigned sponsor window or a shortfall anywhere. One admitted guest spends one unit of the allocation and one on each link. The writer commits those deltas with the visit. A verified import converts one delegated unit to one used unit on each parent atomically. Never count three admissions.

Use the [delegation protocol](offline-architecture.md) for activation, import and closure. Deduplicate by allocation generation and operation ID, matching the signed digest. On a complete frozen journal return the one unused unit on each link, reducing each original parent's `delegated` by one. A lost acknowledgment only replays that result. Missing evidence leaves quantities fenced. Correct an imported spend by a separate authorized reversal against its original period after resolving passage. A correction cannot enlarge the writer's allocation or replenish a later period.

**Existing behavior matters.** `src/shared/contracts/scan-act.ts` allows `group: 'bundle'`. `src/worker/modules/scan/group.ts:{actGroup,undoGroup}` runs separate bundle member effects. Tag input bypasses that bundle path. Block both bundle and individual undo on an enrolled party. Require a unit-aware correction. `repo-group.ts:bundleOf` relates delivery members. `migrations/0305_guest_codes.sql:pass_guest_codes` in the supplied application was superseded by `0603_quad_codes.sql:pass_quad_codes` on main. `modules/kiosk/guest-code.ts:{guestCodeSlot,withGuestCode}` and `modules/quad-codes/service.ts:planGuestQuad` support a bounded code on a pass. A host in `scan_hosts`, a guest code and a bundle are insufficient evidence of an included guest balance. Reuse existing guest passes and agreement checks where the policy calls for them.

`migrations/0022_scan_check_in.sql:scan_presence` is keyed by pass and scope. `repo-gates.ts:capacityFullPredicate` counts distinct passes and exempts an already counted pass. `repo-event-attendance.ts:{eventOccupancySql,eventTotalsStmt}` has the same unit of account. Repeating one pass would undercount the group. Adopt a **single counting rule for the entire occurrence** before enabling parties.

- Start each participating occurrence with its admission dimensions in place before the first sale. Reconstruct counts only from verified visits and retained evidence. Create one unit per distinct scoped pass or linked retained reference. Attach ordered visits, including re-entries. Count first arrivals once and simultaneous occupancy separately. Include the witnessed gate fallback and preserve tracked/inactive distinctions from `repo-event-attendance.ts:verifiedPresenceCtesSql`. Honor `repo-scan-retention.ts:retainedEventCountSql` exclusions and valid non-quarantined proofs. Never count a retained reference again as a live visit. Treat conflicts or unaccounted passages as blocked capacity until resolved.
- For an enrolled scope, every solo channel, manual entry, ticket, party, exit, correction, allocation and import participates in that same count. Require a unit-aware grant at each writer. Keep a member's and an independent ticket's normal pass gate, scan and presence projection. Included guest units have their own admission evidence and no duplicate pass gate. Never sum projected pass counts with unit totals. Advance retention and snapshot watermarks with the same scope. Fence `occupancy/{auto-exit,mark-out}.ts`, undo, `retention/guest-passes.ts:dailyGuestPasses` and deletion. On erasure replace removable links with scoped retained evidence. Do not cascade away capacity.
- One conditional **party** grant extends `scan-write-grant.ts:scanWriteGrant` and `act-check-in-grant.ts:openCheckInGrant`. Add `modules/scan/{party-admission,repo-admission-units,repo-admission-capacity}.ts`. Extend `act-check-in-facts.ts:commitConditions` and `act-check-in-statements.ts:addCheckInStatements` with aggregate predicates and guarded child statements. Keep SQL in repo files. Avoid calling `act` or `commitCheckIn` in a transaction loop.
- Re-read scanner, staff approval, credential, sponsor, ownership, agreement, zone, release, scope and benefit epochs. The current single-pass grant must check `scanPassChecks`, `effectiveReleaseCheck`, credential tombstones, template acceptance, ownership and approval for **each** distinct source. Extend `act-check-in-occupancy.ts:{planOccupancyCommit,addOccupancy}` to combine occupancy and aggregate admission predicates even when the old branch substitutes occupancy for capacity. Validate **aggregate** deltas per counter and seat before writes. Ensure `available ≥ sum(requested)` for each period, reservation and capacity dimension. For a sponsor already inside, conditional on its visit remaining open, only the guests add capacity. Sort locks or predicates by scoped ID. Never use a stale count obtained at presentation.
- Insert the parent, one effect and unit per entrant, counter deltas, visits, gate decisions, passage authorizations, audit and outbox under that grant. Verify expected child cardinalities, claimed gates and receipt invariants via a final in-transaction assertion that aborts the entire batch on a mismatch. A zero-row conditional update alone cannot abort a D1 batch. `platform/authority-batch.ts:grantedBatch` orders grants sequentially and requires common codes. Use one grant with one precondition set here. Use `require: 'one'` and explicit group invariants. Verify statement counts, SQL size and variable budgets in `platform/authority-statements.ts` (32 KiB, 90 grant/read and 40 write binds per applicable statement) before the first change. Qualify 1+1 and 1+2 plans independently. Move a larger party to a qualified writer before reservation or refuse. At a delegated venue apply equivalent predicates in one durable local transaction. No issuer/network call is inside the commit.

## Recovery, admission limits and tests

Logical admission is all-or-none. Physical passage is sequential. Record one outbox command per unit with controller generation and expiry. For on-site sponsorship issue a member permission first. A reservation cannot establish sponsor presence. Release guest commands only after a witnessed sponsor passage and a fresh presence check per release. Fence pending guest commands on sponsor exit. Deduplicate command IDs durably at the gate. After a jam, let through only the remaining confirmed units at the assigned gate, after reconciling the actuator. Never issue a second full unlock sequence on receipt replay.

- **No response after commit.** Recover by transaction ID and original step. Reuse the same receipt and outstanding passage states. A new tap without recovery authority must not spend the next guest entry. A definite refusal consumes no benefits. The anti-replay evidence may already be spent.
- **One of three crossed.** Keep the other two places reserved. After fencing their commands and proving non-use, a supervisor may release just those places and compensate just those units against their original periods. Unknown crossing stays unresolved. If the sponsor never enters, apply the guest dependency and staff review. Safety egress always remains available.
- **Departure and return.** Close the matching unit using a visit slip, independently authorized guest credential or attended selection. Issue no reusable public member identifier. Exit releases concurrency only. Allow a return only with original admission proof, current policy and a fresh occupancy place. A sponsor-required-throughout product blocks further guest privileges after sponsor exit and alerts staff. It must never trap a person.
- **Disconnected.** One site writer can commit the group when locally acceptable proof, complete policy and all units are present. One exclusive isolated reader can do so if assigned every needed ticket, allowance, sponsorship fact and capacity, with no conflicting sponsor exit elsewhere. Basic and SUN have no on-card group state. A Java tuple can mutate at most two supported rights. Those mutations alone cannot commit guest visits and venue capacity. Keep the atomic party feature writer-side. Decline split authority, stale proofs and uncoordinated list-only admission. Offer separate explicitly approved admissions only after closing the first attempt.

| Acceptance fixture | Required outcome |
| --- | --- |
| Included guest count two, three places free, three enter | One parent, three units, two consumed, three occupied. Full replay changes none. |
| One place free, member plus one guest pass | No member visit or guest spend. An explicit solo choice starts a new intent. |
| Two gates race for the last included guest | At most one successful decrement. Other request is a duplicate or needs new approval. Never switch to a paid ticket. |
| Two delegated guest uses, three limiting counters, one used, import and close replayed | One admission, each parent gains one used and ends with zero delegated from this allocation. With a gap, release nothing until verified. |
| Two simultaneous members share a family pool, one right belongs to a child | Check beneficiary and family caps together. Refuse impersonation. A later-ranked restricted benefit can make a full assignment possible. |
| Ticket transfer, expired waiver, issuer removal or sponsor exit between preview and commit | Reject the stale plan as a whole. No uncapped companion. |
| Two month windows, card replacement, old receipt arrives late | Debit the original period once. No credit to today's pool. |
| Member inside, guest exits and returns with permission | No second membership scan or guest debit. Occupancy changes by one each way. |
| Crash after each child insert, counter update, receipt and passage command | Either zero effects or the exact committed plan. Replay emits no duplicate passage. Test unconfirmed hardware separately. |
| Sponsor reserves but never passes, or exits with a guest waiting | Hold guest passage, reconcile pending units and block stale commands. |
| Retention removes an inside, exited or returned guest | Keep active occupancy for inside and returned, one lifetime arrival per unit. Preserve exit undo. Exercise `scan/occupancy/event-place-retention.test.ts` and `retention/scan-attendance-retention.test.ts`. |
| Party size above certified writer bound or unsupported old app | Decline the whole request before the first effect. Never silently fall back to bundle mode. |
