# Admission, tickets and event state

**Decision.** Keep each independently transferable ticket as a pass. Use its scoped scan gate and presence. Represent reserved inventory, service-specific rights and offline assignment separately. For multi-gate venues put the decision authority at the venue for the whole session, even while the WAN works. Small connected events can keep the existing cloud writer.

## Current boundary

Paths are in `src/worker/modules/scan/` on [main](existing-system.md).

- `events-mutations.ts:{createEvent,updateEvent,archiveEvent,assignScanners}`, `events-validation.ts:{checkTemplates,checkWindow}` and `events.ts:commitEvent` validate templates, check-in capability, match values, mode and window. `0014_scan.sql` defines `scan_events` and `scan_event_templates`. Preserve the event's time zone, capacity, re-entry flag and release checks. `expected` is a cached count.
- `repo-gates.ts:GateKey` combines pass, action and scope. `scan_gates` has first-use and repeat semantics. `0022_scan_check_in.sql` adds `pass_check_in` and `scan_presence` with entry/exit state and prior state for undo. `repo-event-attendance.ts:liveEventPresenceSql` checks the winning scan and retention state. `capacityFullPredicate` accounts for retained history. Preserve these predicates and `act-check-in-grant.ts:openCheckInGrant`.
- `group.ts:actGroup` uses per-member keys and can return mixed results. `repo-group.ts:GROUP_MAX` is ten. A delivery bundle can span benefits. Never turn “two tickets” into permission to redeem the newest whole bundle. Keep that operation’s current explicit semantics.
- `session-zones.ts:sessionZoneChecks` excludes zones on an event session. `access.ts:planAccessReads` skips access reads for an event actor. `act-check-in.ts:commitCheckIn` can use a tracked place in place of admission. Do not expect event check-in alone to enforce a VIP area.

## Products and observations

| Service | Proposed record and decision |
| --- | --- |
| General admission | Independent pass and event right. Use a stable event action for all equivalent entry lanes. One first admission consumes the ticket. |
| Reserved seat | Add one seat reservation unique within event occurrence and section, row and seat. A product display alone cannot reserve it. Enforce at sales allocation, ticket issue, exchange and transfer. |
| Multi-use | A right has a fixed initial quantity, remaining count and generation. Only a successful qualifying first entry decrements. Exit and authorized re-entry never decrement. |
| Weekend badge | One badge and one event occurrence per controlled session or day. Resolve day boundaries using the published venue calendar including DST. For an overnight session use the performance ID through close. |
| Season membership | An unlimited, time- and location-scoped product can qualify across a list of performances. Issue a seat right separately for a reserved game. A season benefit does not automatically include guest or premium inventory. |
| Guest and group | Independent guest pass or sponsored unit tied to a present sponsor if required. Confirm number, beneficiary and seats. Every admitted person consumes a capacity place. |
| Workshop, hospitality, VIP | A separate scheduled service or area-specific right references the required main event. A session scoped to the physical zone checks both current event attendance and the requested privilege. Use [controller policy](access-control.md) for the actual door. |
| Refund, transfer or revoke | Fence selection and entry at the writer, wait for delegated units and outstanding passage decisions, then invalidate bindings, update the seat and advance the pass generation. See [lifecycle](enrollment.md). |

A gate **authorizes** passage. A sensor or staff observation **records** passage. Hold an admission reservation against the hard ceiling. Passage atomically converts it to occupied capacity. Only verified exit or authorized proof of non-use releases a place. The current scanner can record a successful entry on the tap. In a sensor-equipped deployment link that entry to a separate passage record. Keep operator displays distinct for admitted, physically observed, unresolved and exited. A turnstile jam, tailgate or emergency evacuation requires reconciliation. Never represent a scan-derived occupancy figure as an audited headcount.

### Membership with guests

Use [one confirmed party transaction](party-admission.md) to admit a member and companions. A guest can use an independently issued pass, an allowance inside the membership, or a selected combination. Count each entrant and track each passage. The one-pass presence key is insufficient for built-in companions. Use one authority for all channels at this occurrence. See [fast venue entry](venue-speed.md) for preselection and lane calculations.

### Two tickets and one card

T1 and T2 are assigned to rink seats 12 and 13. Both are reachable through one subject. The reader requests this game and quantity two. Show the seats and count privately to the customer. Confirm on the controlled interactive surface, never on a passive mirror. Resolve each named entrant’s required checks before reserving. A previous refusal goes to the desk or a [manager here](on-device-manager.md). Confirmation fixes both pass IDs and revisions. At a single writer revalidate both pass states, seat claims, capacity for two, anti-passback, gate predicates and operator authority. Atomically reserve both, record one group ID with two immutable child results, then issue distinct one-time passage authorizations. With one place left, return an explicit quantity choice and consume neither. If only one person arrives, T1 can enter alone and T2 stays unused.

The proposed atomic path is a separate capability of the same check-in service, available only for a bounded group whose full predicates fit one commit. With no internet, one delegated venue or exclusive reader must control both tickets, seat claims, gates, visits and capacity. In the [deferred study](hardware-hold.md) a Java service mutation can cover two rights but cannot commit the venue records. Refuse a group split between a card and a venue or between entrances. Offer separately approved individual admissions only after closing the group attempt. Never offer an atomic guarantee from a loop over `act`.

### Re-entry

- The event policy distinguishes once-ever arrivals from maximum simultaneous occupants. Publish both if required. A departure frees only an occupancy place. It cannot replenish a sold ticket, a guest allowance or a once-ever arrival.
- Scope a solo open visit by pass and occurrence. For a party-enabled scope, use its individual admission units and link the ordinary pass projection. A duplicate in the same direction replays or reports already inside. An explicit exit closes the matching visit, including where commercial eligibility expired after entry. Always preserve the physical safety exit. A permitted return opens a new visit against the original admission with the current occupancy check.
- Route a holder with several open visits to an explicit person or seat choice for checkout. Do not infer departure order from the most recent scan. Without a current coordinated visit or exclusive return token, refuse strict re-entry and send to an attended reconciliation desk.

## Allocation by event type

| Venue condition | Model | Guarantee and sacrifice |
| --- | --- | --- |
| Connected counter, small event | Existing guarded check-in | Global gate and capacity at commit. A network outage stops this path. |
| Stadium with reliable local LAN | One delegated venue writer | All gates share ticket and presence state. All remote issue, transfer and refund channels respect the venue fence. |
| Disconnected assigned entrances | Partition ticket IDs **and** capacity per staffed reader | Once per assigned unit. Redirect the wrong lane. A failed reader can strand its allocation. |
| Deferred only, isolated lanes with secure mutable media, solo entry | Reserve local capacity and visit authority before consuming one exclusive card right | Fence all other copies including QR. Hold the reservation through an unknown card result. Release only on proof of non-use or the applicable exit. |
| Low-value public gathering | Existing eligible code roster or an explicitly limited risk decision | Detect duplicates on one reader. Reconcile overlaps later. No guarantee of unique attendance across readers. Never bypass a safety cap. |

Example with 900 places and no coordination. East receives 400, West 350 and the desk 150. Each partition includes known tickets, visit records and a compatible proof source. Shared TrueTags still require the central verifier. Partitioning a roster cannot make verification available locally. If East fills and West has 80 spare, East cannot admit an extra person until a coordinated transfer retires West's allocation. At 100 at-risk entries per gate the worst-case number of at-risk decisions equals the sum of gate caps, even if every list was signed. Set limits from the organizer’s accepted exposure.

Add `event_seats`, `ticket_reservations` and `admission_passages` with [scoped constraints](database.md). Extend `repo-gates.ts`, `act-check-in-statements.ts`, `act-check-in-facts.ts` and `repo-event-attendance.ts` for remote-authority exclusions and separately verified delegated witnesses. Never manufacture a prior local observation as a new live scan. Test conflicting T1 scans, T2 alone, the last two capacity places, exit after refund, duplicate passage confirmation, joined and split partitions, stale guest sponsorship and renewal across local midnight.
