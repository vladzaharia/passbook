# Offline authority and reconciliation

**Decision.** Issue signed eligibility facts for repeatable benefits. Assign a single writer or disjoint budgets for conserved effects. A venue with local connectivity should run one local authority for the event. An isolated verifier needs an exclusive allocation, a nonexclusive fact or explicit acceptance of an at-risk admission. Otherwise stop. Monetary purchases require the cloud or a reachable venue writer.

**Scope.** Basic, TrueTag and existing barcode channels are the active design. Java Card, standalone DESFire EV3, dual cards and card purses are held alternatives throughout. Their matrix entries, card commits and acknowledgments below describe evaluation criteria only. Do not count them toward readiness. No tag has spending authority.

## Three modes of operation

| Mode | Who can decide and commit | What happens if connectivity changes |
| --- | --- | --- |
| Internet | The owning service uses a guarded write, unless the right is already delegated. A connected reader still consults the venue or controller when one of those owns the right. | A timeout after submission produces an unknown result. Recover the original transaction at its writer. No independent offline retry. |
| Local network only | Paired readers authenticate to a pinned site authority under a signed, bounded delegation. One durable local database owns assigned tickets, stock, entry ceilings or wallet slices. A dedicated controller owns its ports. | Continue inside the allocation and freshness window. Losing the LAN disables those decisions on an isolated reader. No automatic promotion of a cached copy. |
| Fully isolated | The reader verifies locally under a signed policy. Only a local nonreplicated service allocation, a dedicated controller or a pre-approved loss policy can settle the local effect. No isolated financial debit. | Log before service and drain when connectivity returns. Reconnection cannot turn an already made physical decision into a different historical fact. |

Two disconnected readers presented with copies of one unchanged valid ticket have exactly the observations they would have if each were the first reader. If both must accept in that case, both can admit. A signature, a clock, a later deduplication query or an immutable receipt cannot distinguish the cases. The same argument applies to spending, exact headcount and universal anti-passback. Use a single writer or pre-partition authority, as in [O'Neil's escrow transactions](https://cs.umb.edu/~poneil/EscrowTM.pdf) and [Bailis et al. on coordination and invariants](https://sites.cs.ucsb.edu/~rich/class/cs293b-cloud/papers/bailis-avoidance.pdf).

## Evidence by carrier

These are the proposed capabilities. The [existing scanner](existing-system.md) stops raw NFC offline. Its code list, sealing and batch reconciliation serve eligible entry-only setups.

| Profile | Card carries | Reader or controller needs | What a disconnected proof establishes |
| --- | --- | --- | --- |
| Basic | Stable identifier, optionally a signed static record | Signed list indexed by a site-scoped token, secure local storage and matching capability | Association with listed content only. No proof of original silicon or freshness. A copied identifier can win an exclusive right. |
| TrueTag | Dynamically authenticated SUN URI and increasing counter | Qualified local verifier with HSM/SAM-supported key policy, mapping, durable per-tag high-water mark and generation | Authenticated dynamic message newer than that verifier's record. No challenge binding or global freshness. Without this verifier stop secure use. A static signature alone does not upgrade it. |
| Java Card, held | Audience key, certificate, grants, optionally the exclusive mutable state and recovery journal | Public roots, permitted reader key in a secure device, scoped index and challenge source. Financial writes need the separately assessed terminal. | Fresh challenge proof from an audience key. A valid signed grant proves terms. Only a successful exclusive change proves consumption. No symmetric issuer key on the reader. |
| DESFire EV3, held | Protected facts, unique role keys, optional Value and record files | Qualified terminal with local SAM or authorized equivalent secure controller and per-issuer application profile | Successful mutual authentication and file access. Depending on profile, a protected local commit plus evidence for backend verification. An ordinary phone cannot verify this unaided offline. |
| Dual, held | One or both of the preceding card structures | The required verifier for the selected component | Exactly that component's proof. No inference from the other component. |
| Barcode, QR or wallet | Existing code or independently verified wallet evidence | Existing sealed queue and eligible list or approved new delegated verifier | Preserve actual channel assurance. A cached hash or static wallet barcode is not a live device challenge. |

For offline lookup identifiers use a short-lived **per-bundle** lookup index over normalized input under a device or venue key, prepared during trusted enrollment or a refresh with authorized source material. Current HMAC-only tag references do not allow reconstructing a UID. If no safe way exists to build the projection from a fresh enrollment, re-present the tag for consented enrollment or leave it online. Never distribute the global tag digest secret or silently create a plaintext UID warehouse. For SUN, require access to the exact deployed keyset model including tenant-supplied keys. No off-platform key export merely to support offline service.

## Capability matrix

For Basic, use a signed list alone or require a [compact v1 record](offline-tags.md) alongside the list. A separate issuance under the same v1 schema may omit a personal list only when the signed catalog permits repeatable low-risk use before signing. Require current denial state and issuer loss acceptance. A missing roster cannot change an issued requirement. A separately issued **static-only** 424 job has the same low-risk ceiling. Neither policy creates a mutable right on a tag. The TrueTag column requires the exact local verifier and a fenced counter domain for dedicated stock. [Shared TrueTags](public-supply.md) require the central verifier and cannot enter that column during an internet outage. No fallback from a failed SUN attempt.

This table covers **internet-down** use. A cell is the strongest permitted mode subject to all its qualifiers. `Local` means a reachable delegated venue or controller with the right assigned. `Isolated` means the verifier itself has a complete grant or exclusive state. `Risk` is a separately opted-in operational loss, never a guarantee. A dash refuses this carrier as the required proof. A dual card selects the named single component. Every financial and high-risk cell also requires its own consent and terminal policy.

| Service | Basic | TrueTag with local verifier | Java Card, held | DESFire EV3 with SAM, held | Dual, held |
| --- | --- | --- | --- | --- | --- |
| Low-risk membership, library, loyalty identification | Isolated list, risk | Isolated | Isolated | Isolated | Either |
| Season or multi-day eligibility, public gym | Isolated list, risk | Isolated | Isolated | Isolated | Either |
| Exact one-use event, reserved seat, guest or experience | Local or exclusive reader plus holder check for low-risk ticket | Local or exclusive reader, supervised | Local or exclusive card/reader | Local or qualified unit/reader | Assigned side only |
| Supervised low-risk general admission without a conservation guarantee | Risk, staff review | Risk | Risk unless allocated | Risk unless allocated | Same as selected side |
| Group, exact capacity, re-entry, checkout | Local or exclusive reader, low-risk and second check | Local or exclusive reader | Local, or partition both gate and capacity | Same with qualified application | Assigned side |
| Rentals, library checkout or meal units | Local plus holder check | Local | Local or exclusive units and stock | Local or protected units and stock | Assigned side |
| Punch, gift benefit or loyalty mutation without cash value | Local supervised | Local | Local or exclusive units | Local or protected units | Assigned side |
| Ordinary staff door, low-risk hotel or locker | — | — | Local controller or authorized standalone lock | Local controller or authorized standalone lock | Commissioned side |
| Restricted room, VIP or security-sensitive zone | — | — | — | — | — |
| Exact anti-passback or real-time occupancy | Local for public low-risk entry | Local if permitted | Local | Local | Local |
| Monthly transit or concession | — | Operator risk only | Isolated | Isolated | Contracted side |
| Stored rides, distance journey with hard debit | — | — | Assigned service state or qualified transit app | Operator-approved travel application | Assigned side |
| Account-based deferred transit | — | Operator risk only | Risk, capped | Risk, capped | Contracted side |
| Monetary gift, meal, shared or closed-loop balance | Local lookup only, separate approval | Local lookup only, separate approval | Local exclusive allocation or isolated purse | Local exclusive allocation with consent | Local or Java purse only |
| New bank authorization of linked method | — | — | — | — | — |
| New issuer enrollment, profile grant or funding agreement | — | — | — | — | — |
| Verified attribute or age threshold | — | — | Isolated pre-consented signed claim | — in this profile | Java |
| Authentication to a local relying party | — | — | Qualified independent authenticator | — for general login | Authenticator only |
| Personal document signing | — | — | Separate approved signing app and client | — | Qualified signing side |
| Account recovery, transfer, refund, replacement or change of trust root | — | — | — | — | — |

**Profile check.** Follow [customer consent](customer-consent.md) and the [decision protocol](consent-protocol.md). Offline readers never create, extend or infer sharing rights, accept an edit, consume a one-time grant or queue an acceptance. A required check with a prior refusal goes directly to a private desk without another prompt. Skip refused optional data. If an unknown, stale or missing decision prevents a required check, stop before consuming a visit, guest entitlement or payment. No staff override of legally required proof. A cached decision cannot attest current consent. An approval captured at addition for a future online display cannot be redeemed offline. For an optional first-scan offer, let the reconciled winning admission trigger private review only if the offer is still timely. Suppress it when order, recipient or authority is uncertain.

An explicitly authorized [offline staff snapshot](person-profile.md) may support a bounded low-risk check only under the prior grant, pinned purpose, installation, relationship, field set, revocation age and expiry. Keep it encrypted outside the roster, omit history and mark its capture time. Check local denials before every view and purge on withdrawal notice or expiry. An isolated verifier cannot observe an intervening remote withdrawal. Where current status matters, require connectivity. A tag never discloses a Person record.

**Money.** Before an outage, [reserve a venue allocation](stored-value.md) and enroll an independent customer-device approval key. Each order requires fresh confirmation on that device and an atomic commit by the reachable venue. The tag may only locate the allocation. A separate device-only order can start without any tag. Never convert a failed SUN read into a Basic purchase. [Linked-payment alternatives](payments.md) are separate decisions. No new bank approval follows from a local debit.

**Admissions.** An exclusive isolated reader must own every required right, gate and capacity unit before losing connectivity. It can enforce one consumption for a low-risk ticket, even though a copied identifier might arrive first. A service also requiring fresh challenge proof cannot use Basic or TrueTag. In the held solo card alternative, reserve any limited capacity at the gate first and hold it through uncertainty. Re-entry also needs authoritative presence or an exclusive permitted return token. A [party](party-admission.md) needs one venue or exclusive reader controlling every ticket, allowance, seat, gate, visit and required place, including sponsor presence and exits where applicable. Neither a single DESFire right nor a two-right Java commit can supply that authority.

A holder can report loss locally or receive a pending refund receipt while disconnected. No global reissue or credit occurs. An online-only sale may use a permitted identifier as a lookup followed by independent authenticated customer approval. A separate authenticator can satisfy a higher policy in a new explicit flow. It cannot reverse a disclosure refusal. An unknown or failed secure credential is never converted into that lookup.

The transit rows concern operator travel rights. Neither active tag alone proves eligibility for a hard ride debit. A private shuttle can use a delegated noncash service counter and independent eligibility evidence on its LAN. A partner can supply independent operator proof. Only separately issued TrueTags with a fenced counter verifier may participate in a local SUN risk decision. Shared stock always needs the central verifier for a fresh verdict.

## Time and loss policy

Proposed maximum elapsed time since the oldest required policy, time or revocation refresh. Each tenant can tighten it. Apply the minimum of this ceiling, permit, grant, membership term, booking, shift, trust-anchor status, local storage capacity and legal or contractual conditions. A delegated site cannot extend upstream freshness by re-signing an old list.

| Decision | Proposed maximum and authority | Additional limit and owner of residual exposure |
| --- | --- | --- |
| Public membership, low-risk gym, eligibility and nonfinancial loyalty | 24 h, trusted reader time | Organization accepts stale cancellation and identifier substitution for its low tier |
| One event, guest, experience, group, capacity and ordinary event zone entry | 8 h or end of session | Organizer owns stale cancellations. Strict admission consumes allocated ticket and capacity. Explicit risk mode limited per gate and event. |
| Rental, finite benefit, stock | 4 h, site or allocated stock controller | Operator owns asset loss. Stop high-value loans without current holder confirmation. |
| Staff and ordinary controlled entry | 15 min, controller | Building operator accepts the documented revocation lag. Isolate failed ports. |
| High-security entry | Connected authority, deny-list age ≤60 s | No isolated entry. Separate local life-safety and emergency rules. |
| Hotel or low-risk locker | 12 h or earlier checkout or return | Property controls shorter time and immediate local disable |
| Monthly or card-based transit | 24 h, approved validator | Operator accepts term and concession changes in that interval |
| Deferred account transit | 4 h, route and device caps | Carrier accepts uncollectible fares and missing taps |
| Reserved monetary spending | 4 h, approved terminal and reachable venue writer | Wallet operator and merchant agreement cap offline exposure. A fully reserved unit still carries fraud and service-delivery risk. |
| Deferred linked collection, disabled | 1 h, explicit merchant policy | Merchant cap per terminal and sale, see [payments](payments.md). No fresh bank authority. |
| Authorized offline portrait | 15 min or shorter, assigned staff device only | Default disabled. No current-image requirement, history, kiosk display or new permission offline |
| Pre-consented signed claim on a held profile | 1 h, trusted verifier | Relying party accepts stale claim status only for named low-risk use |
| Optional login or signing | Relying party's cached status window, at most 4 h for local login in this design | Signature bytes can be created without a current status check. Do not assert current trust or trusted signing time. |
| Existing code list | Current maximum 24 h and existing restrictions | Preserve existing behavior separately. New event policy uses the shorter ceiling. |

Use a signed time anchor bound to the device key, challenge, monotonic reading, boot identifier and maximum drift. Estimate the earliest and latest possible time. Require the entire interval inside the permitted window. Anchor to elapsed monotonic time with documented oscillator error, never the editable display clock. For example, an initial ±2 s error and a measured bound of 100 ppm contribute ±10.64 s after 24 h. An unknown reboot, clock rollback, lost anchor or state restored from backup disables time-sensitive offline decisions until authenticated refresh, unless a qualified tamper-resistant persistent clock and anti-rollback state survive. A passive card does not acquire a trusted clock by receiving a timestamp.

## Delegation and the return of authority

A signed manifest names issuer, organization, mode, installation, actor requirements, site, session, policy and reader-key epochs, minimum reader build, clock bounds, profiles, effects, allocation IDs, generation, start, expiry, ordered partition, limits and revocation series. Include exact snapshot revision, counts, per-chunk digests, completeness by resource and product class, and the predecessor of each delta. Apply to an inactive snapshot. Verify signatures, monotonic version and integrity of all pages before switching atomically. A missing delta requires a full snapshot. Refuse an unsupported critical field. Keep a restrictive emergency local deny overlay across refresh.

```mermaid
stateDiagram-v2
  [*] --> Available
  Available --> Reserved: remove from old spendable pool
  Reserved --> Active: assignee confirms grant
  Reserved --> Uncertain: activation response lost
  Active --> Draining: close or expiry
  Draining --> Reconciled: frozen final state and complete receipts
  Reconciled --> Available: release proved residual in new generation
  Draining --> Uncertain: writer lost or records missing
  Uncertain --> Draining: authenticated writer recovered
  Uncertain --> ClosedLoss: funded exception with exposure retained
  ClosedLoss --> [*]
```

1. In a single owning-database transaction, lock the unit by a compare-and-set on current version and available quantity, increment the authority generation, remove it from every eligible writer and publish a pending assignment. In a multi-channel system this includes barcode, Wallet, pass API, physical credential and manual adjustment. For issued offline code lists, stop new list and unverified-entry issuance for that scope, fence every live and batch action, positively disarm all old gates and reconcile prior local decisions including kiosk queues. Expiry alone cannot prove that no admission occurred before expiry. Quarantine ambiguous units or select a new unused occurrence. Late conflicting evidence enters adjudication without issuing a second right.
2. Deliver an idempotent, uniquely targeted grant to one site, terminal or protected slot. The recipient persists it and proves activation. During an uncertain delivery assume it could already be active. Neither a timeout nor a currently empty target proves the old authorization is unusable. Require proof of nondelivery before release or a signed, persistent cancellation that advances the target’s generation floor and invalidates earlier sessions. Activation cannot be repeated for a different recipient under the same reservation.
3. During delegation, only that writer changes the unit. A site leader uses a single durable store and no disconnected standby writer. If availability justifies a cluster, require quorum and fencing at storage, with minority writes disabled. A cold spare needs the current journal and positive exclusion of the old writer. Internet reachability alone conveys no right to bypass it.
4. End use with a signed freeze, final generation, last sequence, resulting quantity and journal digest. Import all outstanding receipts and attest the terminal cannot restart that generation. The owning service verifies the arithmetic and releases the residual under a new generation. A card-side freeze requires a protected operation on that card. A signed management request sent to a missing card does not freeze it.
5. If a device never returns, expired readers may have stopped accepting new actions, yet prior transactions can still be in flight. Hold the entire unproved residual as exposure. Only a separately funded replacement, insured loss, documented contractual finality or eventual proof can resolve it. Never reissue the same value solely because a lease timed out. [Stored value](stored-value.md) gives the accounting.

When several limits govern one allocation, reserve them all under one grant. Bind the parent IDs, quantities and periods to the signed assignment. A retry of issuance, spend import or closure returns the original result for the same operation and digest. Quarantine a conflicting digest. Import one business effect against every applicable parent together. Close once against the verified final sequence, returning only the proved remainder to each original parent. A missing receipt fences the unresolved quantity across all its parents.

Use a controller within the physical venue for access, stock or passage sensors even when Internet is available. Issue nonoverlapping capacity budgets per disconnected entrance only when unused capacity can be stranded. A remote gate cannot assume another gate's exit created room in its budget. No universal capacity assertion follows from a card changing state by itself.

## Durable local sequence

**Venue writer.** Persist the approved intent at the till. The venue commits the local decrement, sequence, signed result and export outbox together. If the response is lost, request the original result from that writer and leave goods pending until resolved. Import once, then retain the acknowledgment for closure. No step changes the tag.

**Held card-purse comparison.** The card would own the decrement and need its own recoverable journal.

```mermaid
sequenceDiagram
  participant R as Reader
  participant J as Local journal
  participant C as Card
  participant S as Importer
  R->>J: Persist approved intent and pre-state
  R->>C: Execute once against expected counter
  C->>C: Commit balance, counter and recoverable effect
  C--xR: Response lost
  R->>J: Keep pending, inhibit a second sale
  R->>C: New authenticated session, STATUS for original ID
  C-->>R: Original receipt and fresh proof
  R->>J: Commit decision and receipt
  R->>S: Upload signed evidence
  S->>S: Verify authority, order and unique posting
  S-->>R: Durable disposition and contiguous checkpoint
  R->>C: On next authorized contact, relay signed ACK
```

### Local journal requirements

- **Preparation.** Use a native encrypted journal, an installation key in protected hardware, crash-consistent writes, a monotonic reader sequence and a protected last acknowledged checkpoint. Persist the pre-state, approval reference, intent bytes and request hash before issuing a possibly committing command. If the journal, clock, credential, storage quota or key health check fails, stop. For SQLite qualify WAL with FULL synchronous behavior, file protection, filesystem barriers, power interruption, backup exclusion and checkpoint recovery on the actual device. [SQLite durability rules](https://www.sqlite.org/pragma.html#pragma_synchronous) explain the storage assumption. A browser cache alone is unsuitable for monetary or physical actuation guarantees.
- **Local effects.** For a reader-owned partition, update authority balance, local gate or stock and store the signed result and outbox in one local transaction. For a card commit, persist the result before displaying success. Bind the service delivery attempt to the decision ID, record actual sensor or staff confirmation separately, and never double-open after a reboot. Flag admission without passage as an exception. Suppress automatic relay retries.
- **Evidence.** A signed device envelope carries transaction ID, issuer and mode, profile, actor reference, terminal epoch/sequence, policy and snapshot IDs, generation, right or allocation, expected and resulting counters, intent and effect digests, decision and reason, time interval, action receipt, local delivery state and previous journal digest. Seal sensitive fields to the importer using approved recipient encryption. Store only necessary retained evidence. A hash chain exposes gaps when anchored externally. A wholly lost isolated tail may be unknowable.
- **Startup.** Validate storage key, signature chain, high-water mark, pending operations, time basis and current snapshot before arming RF. A normal app restart with intact durable state can resume. A new device cannot bootstrap trust offline. A rollback, missing terminal counter or cloned database quarantines the installation. On lost-reader report revoke credentials and permits, block fresh delegations and preserve a separate authenticated recovery intake for old evidence.
- **Outage.** A card with a full journal stops consuming. It may still prove unaffected nonexclusive facts. A disconnected reader at its quota stops admitting or selling. A depleted budget cannot borrow another terminal's allowance. Alert before either limit. A replacement operator signs in independently within the same delegated scope.

## Import rules

1. The scanner uploads bounded batches under [the versioned API](api-contracts.md). Validate the envelope and issuer-signed allocation, key and actor epochs **as of the recorded decision**, plus the current submitter's right to import. A current loss report can require manual adjudication. It must not erase a real prior obligation. Preserve the raw signed envelope until adjudication. Do not feed a committed debit or entry back through today's live action route.
2. Store the receipt and a durable state of received, pending gap, accepted, duplicate, rejected or disputed. Enforce both transaction semantic identity and uniqueness of authority generation and effect counter. A repeated digest returns the original disposition. A different digest at either identity quarantines the stream and creates an incident. A reader sequence orders only that reader's own observations.
3. Verify strictly contiguous effect counters per [defined stream](card-data-formats.md). Two service rights consumed together have one parent counter and two dependent effects. Never require contiguity independently per right. If effect 9 arrives before 8, retain 9, request 8, withhold settlement and keep acknowledgement at 7. Validate the resulting amount and supplied receipt for every transition. For a nonexclusive fact, late observations can be appended without inventing serial order. SUN's message counter can have natural gaps and must never be interpreted as a debit sequence.
4. Commit the verified projection, posting or gate and its outbox under one grant at the owning store. For an external ledger, retain import-pending until the owner returns an idempotent durable receipt. A crash after commit replays the result. Card and reader checkpoint acknowledgements are separate. A transport ACK for a batch never permits deletion of missing or unresolved entries.
5. Return per-item dispositions and signed contiguous acknowledgements. Evict local protected material only after durable acceptance or a final archived exception. A lost acknowledgement resends the same item. A delayed revocation conflict records the historic decision, affected unit, loss owner, user notification and compensating workflow. Never silently delete, backdate a live staff approval or charge a second source.

**Execution examples.** Gates East and West lose the LAN with no preallocation. East may still recognize the season member under the signed policy. Both must stop selling the last seat. In the held alternative a card with a single committed seat grant can enforce the seat once if the reader also has available capacity. A cloud QR scan cannot consume the delegated seat. If that card committed and the gate jammed, a supervisor reviews the same receipt and passage log. A second seat is never selected as recovery.
