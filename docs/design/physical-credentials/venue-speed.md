# Fast event entry with TrueTags

**Decision.** For a busy event, assign admission and capacity to one venue authority before opening. Commission dedicated wired lanes for one TrueTag layout. Prepare the request before the tap, read the card once, let the visitor remove it, authenticate the message and then commit at the venue. Keep attended mixed-media and accessible entry available. A shared PassBook card still needs the central verifier, even when the venue owns the ticket.

## What to promise

The following are **proposed acceptance limits**, unmeasured. Each clock starts at the first stable detection of a card by an armed reader, before activation and host notification. A sensor showing when the person first offers the card also captures polling delay. Report that delay and total visitor time separately. Never start the clock at the first application command.

| Milestone on the same presentation | p95 | p99 | Required evidence |
| --- | ---: | ---: | --- |
| Card can leave | 100 ms | 160 ms | Complete image and observed UID in the trusted host, framing checked, card operations finished, removal cue visible |
| Proof verified | 200 ms | 330 ms | Authentic message, current credential and approved issuer relationship, durable counter claim, scoped verdict verified by the writer |
| Decision available at the lane | 250 ms | 400 ms | Authoritative admission or refusal committed, receipt and any passage instructions durable, matching result rendered |

Measure an ordinary solo tap with a single unambiguous eligible outcome. Qualify preconfirmed groups as a separate population. Measure negative decisions, exceptions, outages, cold starts and recovery independently and publish the all-arrivals distribution too. A removal cue gives no permission to pass. Only an approved result can enable a passage, and only through the authorized controller. Record sensor-confirmed crossings separately.

The [other acceptance targets](performance.md) remain p95 **600 ms** for fixed mixed admission, **1.2 s** for staff phones and **250 ms** for a dedicated local transit validator. Phones have OS discovery and scheduling outside our control. Transit uses its own local proof and fare process. A cloud-only event may be simpler to operate and belongs in the ordinary online budget unless it passes this full test.

## Prepare the lane and the writer

1. **Prove the writer assignment.** Use the [allocation protocol](offline-architecture.md) to move one event occurrence's gates, seats, rights, capacity, presence and applicable guest budgets to the venue. Reconcile old lists, disable competing writers and persist the signed generation and expiry. Route QR, Wallet, manual admissions, corrections, transfers and refunds through this authority or fence them. An unreachable writer never licenses a second writer.
2. **Prepare decisions.** Build a local, scoped index from issuer subject and occurrence to all applicable rights and their versions. Precompute permitted action classes and priorities. Keep gates, usage, revocation, occupancy and remaining capacity authoritative at commit. Check completeness against the signed snapshot and update watermark. An omitted fifth, ninth or later ticket must lead to a complete lookup or an exception. Never admit from the first populated page.
3. **Commission the reader.** Pair the scanner and installation, pin the USB slot, tested firmware and host build, disable keyboard output and automatic success sounds, test the removal detector, and start the protected journal. Warm the authorized connections and key handles. Confirm healthy clocks, policy, deny lists, writer generation, free space, staff role and controller state. Disarm on loss of a prerequisite.
4. **Issue work before detection.** Use [the signed intent contract](api-contracts.md) at `POST /scan/credential-intents` or its delegated equivalent. Bind `purpose=admission`, `profiles=["sun"]`, audience, mode, actor, scanner, session, reader, event resource, action, direction, policy and terms digests, authority generation, unique transaction, salt, challenge and expiry. The default quantity is one. Persist the prepared operation before use. Permit one armed intent per antenna. Replace unused intents out of band within the normal 30-second validity, consuming or invalidating each old slot before another is armed.
5. **Handle parties deliberately.** For the [preconfirmed party route](party-admission.md), pair the plan to the exact reader before arming. Replace the unspent solo intent, then bind the explicit request and confirmed benefit plan to the terms digest. Match its holder, credential generation, reader scope, product revisions, count and single-use approval. Staff selection alone cannot spend a guest benefit. Keep unconfirmed parties and choices out of the automatic lane. Ten entrants is a wire limit. Enable only plans the writer has proved it can commit atomically.

The prepared intent identifies the requested operation. SUN cannot sign its challenge or establish who is presenting the card. The authenticated host binds evidence to the intent. Preserve those distinct [assurance facts](security.md).

## One capture

Use the owned **ACS ACR1555U over USB** and a retail **ACR1552U** as candidates. The [ACS reader specification](https://www.acs.com.hk/en/products/575/) and [ACR1552U manual §5.3.3.1](https://www.acs.com.hk/en/download-manual/13473/REF-ACR1552U-Series-1.06.pdf) describe the transport and UID command. The [ACR1555U manual §5.5.3.1](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) covers the owned unit's family. Verify its actual revision. No vendor Bluetooth library, SAM, mobile entitlement or custom firmware is a prerequisite for this USB read. Qualification must establish notification delay, physical field isolation, indicator control, card-removal handling, sustained duty and response length on the deployed pair.

On fetched main `0cea716cf562f949d6f1418ce9b21680cfc7fbe3`, `sdk/python/src/passbook/station/_card.py` provides `PcscReader.connect` and the `Card.transmit` interface. Its issuance helpers `wait_for` and `wait_gone` poll at **250 ms** by default. `_relay.py:read_url` asks for up to 256 bytes for personalization read-back. Keep that station for provisioning. For the lane, use a resident signed [native host](desktop.md) with a [PC/SC status-change watcher](https://learn.microsoft.com/en-us/windows/win32/api/winscard/nf-winscard-scardgetstatuschangew), one owner and one bounded call for the complete exchange. A host notification can itself be late. Measure it against the actual field. Never push unrestricted APDUs to the browser or load the station's programming credentials at a gate.

Use the [fixed USB sequence](desktop.md) only after checking E103, MLe, public E104 mapping, exact URL format, UID policy and SDM settings during commissioning. Pin the approved route in the lot and reader manifests. General `src/web/scan/input/reader/{read-tag,read-type4,ndef}.ts` still performs discovery for other layouts.

| Host exchange, synthetic hex | Acceptance on the commissioned profile |
| --- | --- |
| `FF CA 00 00 00` | Reader UID request if same-activation metadata is unavailable. Require the observed seven-byte fixed UID. |
| `00 A4 04 00 07 D2 76 00 00 85 01 01 00` | Select the NFC Forum NDEF application. Check status and any allowed response. |
| `00 A4 00 0C 02 E1 04` | Select file 02 with the qualified ISO file identifier. |
| `00 B0 00 00 57` | One READ BINARY of 87 bytes, including NLEN. Require exact length and successful status. |

Require `90 00` throughout. The three card commands total 25 command bytes and at least 93 response bytes including status. At 106 kbit/s the payload alone takes about 8.9 ms. Activation, framing, turnaround, waiting, USB, driver and OS scheduling dominate the remaining uncertainty. A reader UID request adds host traffic. The [NXP data sheet §§9.3.1 and 10](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) describes counter advancement on the first qualifying read and ISO commands. One contiguous response avoids mixing data across activations. Count incidental polling and hidden reads in qualification.

For `src/worker/modules/nfc/ntag424/sdm-layout.ts:sunTemplate` with `passbook.mobile` and synthetic slug `k0000001`, require `00 55 D1 01 51 55 04` followed by exactly 80 ASCII bytes. Check the approved host, path, slug and single `?p=` and `&m=` fields. The 32 and 16 hex digits begin at file offsets 36 and 71. No extra data, query decoding or redirect. A second signed record changes NLEN, the first record flags and total length. Give that stock its own measured complete-image route or redirect it to mixed entry. Never accept its prefix as an 87-byte card.

No VAS, alternate application, CC sweep, speculative second read, card write or WAN call occurs during the hold. An ambiguous field, partial image, unexpected status or wrong layout ends capture. Do not downgrade to UID. Signal removal only after capture is over. Keep the antenna latched until actual removal and disposition. Disconnecting a PC/SC handle alone cannot establish removal.

## Authenticate once, then decide once

```mermaid
sequenceDiagram
  participant R as Armed host
  participant C as TrueTag
  participant A as Venue writer
  participant V as PassBook verifier
  participant G as Gate controller
  R->>C: Select NDEF, E104, read once
  C-->>R: One complete SDM image
  R-->>R: End hold and cue removal
  R->>A: Present transaction and sealed evidence
  A->>V: Forward signed request and opaque evidence
  V->>V: Verify and durably claim counter
  V-->>A: Signed scoped verdict for this writer
  A->>A: Commit visits, gates, receipt and outbox
  A-->>R: Approved receipt for this lane
  A->>G: One command per approved passage
  G-->>A: Passage observations or unresolved state
```

**Shared public card.** Use the [presentation operation](api-contracts.md) once over a warm connection to the assigned writer. The installation signs its generation, sequence, actor scope, intent digest, step key, transaction, observed UID and unmodified evidence. Seal the sensitive content to PassBook. Persist the sealed request, digest and recovery reference before sending. The venue forwards that envelope with its authority assertion. The central service authenticates the installation and delegation, enforces rate limits and validates the exact assigned layout, key policy, SDM proof, carrier state and authorized relationship. No page or organization gets a shared key, UID lookup service, raw URI or reusable global subject. The physical UID remains observable at the antenna.

Use tenant-scoped verification for single-issuer cards. On main `src/worker/modules/nfc/systems/sun.ts:verifySunTap` checks the requesting organization's keyset and authenticates without consuming. `sunStale` checks keyset, key version and counter. `nfc/repo-sun.ts:{sunFreshCheck,consumeSun}` and `scan/act-claim-grant.ts` guard the actual advance of `nfc_tag_sun`. Add the proposed shared-carrier verifier under `modules/carriers/` using `nfc/sun.ts:verifySun` and the same conditional update semantics. Never relax the organization predicate or try tenant keys in succession.

- For a shared card, keep one restricted counter head per physical SDM environment and provisioning generation, across **all** organizations, audiences and lanes. Bind it to `carrier_environments`, the authorized keyset and mode. Store highest accepted counter, key version and writer generation. A key rotation alone cannot reset it. Require proven reconfiguration and fencing for a new counter generation. The 24-bit counter cannot wrap into acceptance.
- Atomically compare the authenticated fixed UID, active generation, allowed key version and strictly increasing counter, advance the head and store an immutable presentation result keyed by transaction and step. Check exact retries by principal and request digest **before** testing freshness again. An identical retry returns the prior verdict. A conflicting digest, another transaction claiming the same counter, or a delayed lower response is refused. Counter gaps can occur without an admission. Preserve gap monitoring. Do not treat a SUN message as proof of distance or a fresh reader challenge.
- Return a signed, single-use verdict bound to organization, mode, audience, pairwise credential and generation, reader, writer generation, transaction, evidence digest, intent, relationship revision and short expiry within the intent. Keep the underlying counter private. The writer checks scope, expiry and current local revocations and redeems the verdict once. A valid but unused proof can be lost without spending a ticket. A refusal, cancellation or crash never rolls the counter back.

**Dedicated venue stock only.** A venue may replace the central round trip for a separately issued cohort after proving an equivalent protected verifier, exact key rights and a durable counter authority common to every accepting lane. Commission an isolated keyset and restricted HSM or qualified SAM-backed verification path. A SAM slot alone proves nothing about key isolation or replay control. Transfer and fence the counter head as well as the admission rights. Disable competing cloud consumers, including other uses of that stock, for the lease. Never delegate PassBook-wide keys. The issuer must qualify denial updates, trusted clock, cold start and recovery before autonomous use. The [event freshness limit](offline-architecture.md) is at most eight hours since current policy and deny state, shortened by session end, grants, lease, revocation policy and clock uncertainty. A venue lease by itself cannot authenticate a shared TrueTag during internet loss.

**Single admission writer.** Resolve the scoped alias through the [complete selector](credential-selection.md). Recheck rights, issuer and staff authority, policy and approval epochs, denials, sponsor presence, seats, gate state and aggregate capacity. Under one durable local transaction claim the verifier result, write `credential_transactions`, effects, visits, gate and presence changes, receipt, journal sequence and outbox using the [party invariants](party-admission.md). A group commits all entrants or none. Use the [cloud grant predicates](events.md) at a cloud writer. No network or key-service dependency belongs inside the admission commit. A local failover needs the committed log and a fenced former leader. Publish downstream scan history and counts idempotently after commit.

## Slow or uncertain decisions

| Situation | Lane and authority behavior |
| --- | --- |
| Multiple cards, RF loss or incomplete evidence before submission | End the hold. Request one clean presentation of the same intended card under the live transaction. After one guided retry, move to assistance. No automatic protocol fallback. |
| Valid proof needs a choice or another identity check | No redemption. Only the original authorized scanner may complete its live choice. For transfer to a desk, first cancel and fence the old transaction or recover it, then start an authorized new presentation. |
| No result by 400 ms | Show waiting and record a latency miss if it exceeds the target. After an initial proposed 1 s lane deadline, enter `pending`, inhibit automatic passage and query the original transaction. Never retry as a fresh ticket. |
| Proof saved, admission response lost | Recover via the same transaction and step key. Complete only while still authorized. A committed receipt replays without a second gate pulse. Fence the controller against late commands using a per-encounter generation and passage expiry. Suppress late green signals for a visitor who has left. |
| Writer, quorum or controller uncertain | Stop the affected lane. Keep reserved capacity and outstanding commands until passage or non-use is established. Require controller-side deduplication, expiry and generation checks. Preserve independent safety egress. |
| WAN unavailable | Shared cards need assistance or a separately authorized credential, subject to the same pending check. Dedicated stock continues only under the qualified local verifier and active lease. An isolated reader cannot self-elect. |

Use the [reader state machine](reader-architecture.md) for cancellation and expiry. A latency threshold is never permission to ignore an unresolved operation. Disarm on stale authority, power loss without recoverable journal, failed equipment checks or an unsafe queue. Re-arm only after the previous operation is terminal or securely handed to recovery, with the controller fenced against stale commands and the antenna clear.

## Size for people and transactions separately

**Example.** 20,000 people over 30 minutes average 11.11 people/s. A planning peak factor of 2 gives 22.22 people/s, equivalent to 80,000/hour while that peak lasts. Target 70% utilization at that peak to allow ordinary variation. These are example operating assumptions. Use the venue's measured arrivals per entrance and approved flow limits for deployment.

| Physical assumption | Planned throughput per point | Active points at peak |
| --- | ---: | ---: |
| One completed passage every 2 s, if proven and permitted | 1,800/hour × 0.70 = 1,260/hour | ⌈80,000 / 1,260⌉ = **64** |
| UK Green Guide maximum where applicable | 660/hour × 0.70 = 462/hour | ⌈80,000 / 462⌉ = **174** |

The [UK Sports Grounds Safety Authority ingress guidance](https://sgsa.org.uk/physical-factors/circulation/ingress/) caps planning entry rate at 660 people per entry point per hour and calls for the lower observed rate when constrained by more than low demand. Its [capacity guidance](https://sgsa.org.uk/physical-factors/calculating-safe-capacity/) also covers the other limits on a ground. The 70% margin and peak factor are PassBook planning assumptions. The 64-lane estimate is theoretical. Neither count establishes safe capacity. Two antennas feeding one turnstile still have one physical point. Add spares and separate resources for assistance, screening and accessible entry. If the site cannot support the required flow, stagger arrivals, change the window or reduce demand.

Record the full headway between consecutive people, including approach, clearance, missed reads, barrier movement and rearming. Grouping reduces requests while leaving one passage per person. Size assistance independently. For example, if 5% of 22.22 solo arrivals/s divert for 30 s each on average, then ⌈22.22 × 0.05 × 30 / 0.70⌉ = **48 staffed positions** at the same utilization. Measure diversion rates and time spent blocking the original lane. Improving exception handling can save more staff time than reducing a short RF exchange.

**Service budget.** The following allocations describe a single plausible execution within the goals. They are engineering constraints to test, never sums of stage percentiles.

| Elapsed window | Illustrative allocation | What must be warm |
| --- | --- | --- |
| 0–100 ms | 35 ms detection, host notification and activation, 50 ms UID and card exchange, 15 ms framing and release | Powered antenna, prepared intent and live driver |
| 100–200 ms | 15 ms journal, device protection and LAN handoff, 40 ms round trip to PassBook, 35 ms policy, key service, SUN and counter commit, 10 ms verdict validation | Authenticated connections, bounded key lookup, primary counter writer |
| 200–250 ms | 5 ms indexed selection, 25 ms queue and durable writer transaction, 20 ms result protection, LAN and display | Local authoritative store, current signed index and tested flush path |

Measure every internal Worker, database and key-service trip. A site with 100 ms WAN RTT cannot rely on this shared-card example. Move it to the measured mixed or ordinary budget, improve connectivity, or commission qualifying dedicated media. Do not move common keys to a gate to meet a timing target.

For a solo peak, allow at least 22.22 proof attempts and decisions/s before retries, plus passage acknowledgments, intent refresh, staff and spectator reads and background imports. At a stress target of 50 decisions/s, one fully serialized resource has at most **14 ms mean exclusive work per decision** at 70% utilization, counting all related writes to that resource. A 25 ms elapsed commit window can include queueing and overlapping work. A 25 ms exclusive service time would saturate at 40/s. Test the counter writer, admission store, hot capacity row, passage controller and outbox independently. Partition only disjoint inventory and counted capacity. Keep an atomic party on one writer. Preserve durable flush or quorum acknowledgment under load.

## Release evidence

- **Software.** Extend `src/worker/modules/nfc/ntag424/sim/{program,verify-tap}.test.ts`, `src/web/scan/input/reader/{read-tag,reader-source}.test.ts` and `sdk/python/tests/test_station.py`. Replay the exact image and command trace, altered NLEN, wrong layout or host, UID mismatch, old generation, concurrent equal counters, skipped counters, reordered responses, choice, identical retry and changed request under one key. Verify that no attempt can exceed its authorized party size, consume the same admission twice or cross organizations.
- **Integrated venue.** Exercise simultaneous last-seat and guest claims, held cards, two lanes racing, power loss after proof and after admission, lost responses, late controller commands, WAN loss, local partition, lease expiry and writer replacement. Require at most one committed plan per transaction, zero duplicate passages authorized, no admission before durable proof and decision, and complete accounting for unresolved visits. A signed verdict without a commit may spend only freshness.
- **Physical.** Measure at least 10,000 routine presentations per important combination of stock, reader revision, firmware, driver, OS, antenna assembly, network and authority. Include different card positions, rapid alternation, field overlaps, long holds, noise and degraded connectivity. Observe RF and indicator transitions with independent instrumentation. Test removals immediately after the cue. Reject readers that require an unreported second read or cannot meet the claimed single-card behavior. Run the anticipated peak, simultaneous bursts and a full event-length soak with realistic journal and background load.
- **Report.** Correlate monotonic host spans with hardware capture and measured clock uncertainty. Publish p50/p95/p99 and maxima for each cumulative milestone, missed and duplicate reads, first-presentation completion, timeouts, pending age, exceptions, physical headway, queue depth and people/minute. Include failed routine attempts in deadline miss rates. Never hide a stalled lane by stopping demand generation while it is busy. Collect only scoped timing and reason data. Exclude UIDs, URIs, dynamic fields, pass identifiers, names and images from telemetry.

Qualify central and delegated verification separately. A site that misses any percentile target, integrity requirement or safety condition loses the fast-lane designation until the affected configuration passes again. No PassBook hardware benchmark or live crowd test is claimed here.
