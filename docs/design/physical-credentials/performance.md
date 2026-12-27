# Performance, endurance and operating capacity

**Acceptance targets and sizing assumptions.** All PassBook numbers below are proposed budgets or arithmetic examples. There are no measured PassBook card timings in this design. Record the exact [purchased variation](public-supply.md), reader, firmware, antenna, OS, applet mix, key version, RF data rate, network profile and test population. Refuse a deployment class that cannot meet its target without lowering assurance.

**Active measurements.** The account and consent trial uses existing devices. Qualify only Basic and TrueTag for NFC admission. Java, DESFire, dual, purse and signing rows, including their RF and endurance calculations, are isolated research budgets [on hold](hardware-hold.md). No held timing is an active acceptance gate.

## Targets

Time an armed reader from first stable field detection to its verified local decision or durable commit, excluding the person's approach. Measure launch, OS permission, orientation retries, confirmation and actuation separately and report user-perceived elapsed time too. Component targets overlap. Never add component percentiles and call the result a measured percentile.

**Dedicated TrueTag entry.** The [qualified fixed lane](venue-speed.md) has three cumulative deadlines from the same detection, including driver notification. Test solo and preconfirmed party traffic separately. A shared card requires the central verifier. Only a separately issued, delegated cohort may use a qualified local verifier.

| Milestone | p95 | p99 | Completion |
| --- | ---: | ---: | --- |
| Capture and release | 100 ms | 160 ms | Image, observed fixed UID and removal cue |
| Verified proof | 200 ms | 330 ms | Scoped verdict checked after durable counter claim |
| Durable decision | 250 ms | 400 ms | Writer commit and result at the lane. Time physical passage separately. |

**Other stages and services.** Measure these in their stated environments. The general activation, local verification and network budgets below cannot be substituted for the dedicated lane's cumulative limits.

| Stage or service | p95 target | p99 target | Scope and constraint |
| --- | ---: | ---: | --- |
| Detect and activate | 80 ms | 150 ms | Fixed reader, single supported card. Armed phone budget 200 / 400 ms. |
| Select first permitted application | 35 ms | 75 ms | One explicit route. Count failed probes separately. |
| Java proof after selection | 450 ms | 850 ms | Warm hardware-supported handle profile. Include HPKE and certificate verification. |
| Basic ID / local SUN verification | 50 / 120 ms | 100 / 250 ms | After activation. SUN assumes local protected verifier and no WAN. |
| DESFire authentication and short protected fact | 150 ms | 250 ms | Fixed terminal and local SAM |
| Local rule and deny-list evaluation | 20 ms | 50 ms | Warm signed index, no I/O to cloud |
| Local durable journal commit | 30 ms | 75 ms | Include flush under realistic concurrent load |
| Online eligibility and commit | 400 ms | 900 ms | From native submit through Worker and authoritative write, one client RTT, no PSP, no human choice |
| Staff mobile ordinary admission | 1.2 s | 2.0 s | Warm policy, one tap, no second negotiation. Use the [interaction deadlines](reader-architecture.md). |
| Fixed mixed-media admission | 600 ms | 1 s | Local decision and authorization. If Java fails, require faster qualified media or re-size lanes. |
| [Private operator view](operator-history.md) refresh | 1 s | 3 s | Successful profile save through authorized connected repaint, including thumbnail. Optional history loads independently of admission. |
| Door to controller output | 400 ms | 700 ms | Local short credential. Java deployment may require a separate attended 800 / 1,200 ms class. Measure mechanical opening separately. |
| Transit validator | 250 ms | 400 ms | Dedicated fast native travel profile, local tariff. No cloud, generic applet sweep or human chooser. |
| Prepaid debit | 900 ms | 1.6 s | Optional qualified purse, authenticated commit and durable receipt after customer confirmation. Excludes the bounded J3R180. |
| Linked payment attempt | 3 s | 8 s | Approved method-bound request to first provider answer or explicit pending. Time holder authentication, hosted Checkout and final resolution separately. |
| Personalization | 5 s | 10 s | Warm mobile update of one existing audience. Station target 60 / 120 s per fully commissioned Java card excluding print and cure. |
| Document signature | 1.5 s | 3 s | P-384 with SHA-384, verification complete after holder authorization, warm certificate. Measure an approved P-256 variant separately. Time VCI and certificate discovery separately. |
| ML-DSA-65 | 5 s | 10 s | Same conditions, [separate evaluation signer](post-quantum.md) |
| Evidence sync | 1 s | 3 s | One 32-item signed batch to durable intake over 10 Mbit/s upstream, 50 ms RTT. Track time to posting and gaps independently. |
| Revocation propagation | 30 s | 60 s | Connected enrolled sites, measured to acknowledged enforcement. Apply stricter local entry policy if acknowledgments are absent. |

For [profile delivery](person-profile.md), require the current revision on every fresh authorized online read after commit, even with delayed invalidation. Measure open-view updates on the reference network with healthy and missed notifications reported separately. Target p95 under one minute for materialized secondary copies. Count pending, rejected and superseded revisions separately. A provider push alone cannot establish a device refresh. A required human photo comparison or [document check](document-check.md) has its own timing record. Separate optical capture, chip read, trust validation, review and correction commit.

### Radio and crypto budget

Count a command and its response as one exchange. Transport block splitting, driver commands, waiting time extensions, ISO status chaining and selection performed by the OS add costs. Do not count a cryptographic algorithm name as a speed guarantee.

| Path | Expected exchanges and bytes | Cost center to instrument |
| --- | --- | --- |
| Basic | UID may arrive with activation, or one reader-specific UID operation. 4, 7, 8 or 10 bytes before normalization. | RF acquisition, PC/SC and local lookup |
| TrueTag, commissioned lane | Three card exchanges, optional reader UID request. One 87 B E104 image for the pinned layout. | No WAN during hold. Measure post-release protected submission, verifier, counter claim and admission writer separately. |
| TrueTag, general discovery | Two SELECTs and CC read, file SELECT, NLEN read and one or more body reads for `read-type4.ts`. NDEF file up to 256 B including NLEN. | One coherent dynamic image. Instrument OS probes, hidden reads, MAC and freshness. |
| [Optional static record](offline-tags.md) | On factory-layout NTAG213, one entry with link consumes 144 B using compact v1. Dedicated TrueTag E105 adds a file selection and up to 128 B of reads. | Measure framing, signature, catalog, clock and roster checks. Shared stock keeps E105 protected and the fixed lane never reads it. |
| Java handle | SELECT + BEGIN + 4 OPEN + 3 NEXT = 9. Synthetic 670 B input and 703 B sealed reply, plus fixed APDU overhead. | On card verify permit and signed request, generate ephemeral material, sign presentation and seal to reader. On host verify issuer and proof and open HPKE. |
| Java with two rights | 691 B OPEN and 726 B sealed response take 9 exchanges. A sealed 237 B RIGHTS query and 720 B reply add 2 commands and 3 NEXT calls, 14 exchanges total. A local index lookup or chooser may require a retap. | Authenticate grant set, verify signed rights and policy completeness. Use preselected products for speed. |
| Java purse, larger build only | Example 782–829 B state response, usually 10 exchanges through OPEN. Allow another 2–3 mutation fragments and 1 additional receipt read, roughly 13–14 total. | Additional HPKE open, instruction verification, persistent commit, receipt signing, seal, host verification and durable write |
| DESFire | Estimate 7–10 for selection, discovery authentication, seed, role reauthentication and fact reads. Add roughly 5–9 for value, journal, reader binding and commit. | SAM round trips and terminal mode, AES secure messaging and write time. Profile a second selection explicitly. |
| Dual | Selected component budget plus zero or one qualified engine select | RF reset and reacquisition count as a second presentation |
| PIV | Plan 3–6 warm logical exchanges for selection, PIN and operation, plus secure messaging, pairing and GET RESPONSE as required. A 2 KiB certificate adds at least 9 chunks at 240 B. | Middleware, PIN, pairing and session renewal, device signing, certificate and trust validation |
| Commissioning | A 36 KiB load at 192 usable B per block would require 192 blocks before administration. Actual GP payload and APDU counts vary. | HSM transport, GP encryption and receipts, EEPROM and verification. Prefer a local contact path. |

At 106 kbit/s, 1,373 payload bytes alone take at least 103.6 ms. At 424 kbit/s the bound is 25.9 ms. For the 2,374 bytes in the example with two rights the bounds rise to approximately 179.2 and 44.8 ms. Include framing and direction changes. A 40 ms host round trip for each of nine commands adds 360 ms before computation. Keep normal proof and SAM processing local. Do not depend on a WAN relay per exchange at doors. For the 450 ms Java stage reserve roughly 150 ms for link and framing on the qualified route, 200 ms for on-card operations and 100 ms for host cryptography and OS scheduling. If measurements exceed the split, review the route, hardware and target. Keep the assurance requirement intact.

Synthetic size checks use the exact deterministic CBOR field widths in [card formats](card-data-formats.md). The second case uses a six-byte AID, maximal u32 version fields and a u16 action. Two 16-byte right IDs appear only in the sealed query. The 720-byte response includes a 216-byte signed selection and two 202-byte grants with full u32 counts. The maximal two-right receipt example occupies 114 bytes of the 124-byte payload allowance. These check encoding fit only. Measure actual stack, transaction storage, card key objects, power and radio time on a fully occupied [production layout](java-card.md).

## Separate profile and exception timing

Proposed acceptance targets on a warm, managed reference connection. Record both client and server spans from one trace ID without attributes or values. Include authentication and policy in service timings. Count customer deliberation, waiting for staff, badge entry, document checks and physical retaps separately from a normal lane. Report p50, p95, p99, timeout and abandonment rates for each population, and the fraction diverted to assistance. Excluding a slow path from the normal denominator must never hide its volume.

| Service | p95 objective | Stop condition |
| --- | ---: | --- |
| Ordinary admission needing no private field | 0 extra profile requests | Detect unexpected field lookups or photo bytes on the hot path |
| Protected preflight to visible choice or referral | 500 ms | No success until any required check finishes |
| Confirmed choice or desk decision to durable receipt | 600 ms | Recover the same operation after a timeout |
| Help submission to call ID, then to online responder UI | 500 ms, then 2 s | A notification is never proof someone will arrive |
| Current portrait after authorized open | 750 ms | Reserve layout space. No substitution of a prior photo |
| Profile save to refresh on an authorized connected view | 1 s p95, 3 s p99 | Hide expired content. Never repaint on a later visit |
| Confirmed manager command to cleared private display | 250 ms after server receipt | Clear immediately on lock or cancellation |

Measure with at least one low-end supported handset, portrait and landscape kiosk, congested Wi-Fi and a fixed wired desk. Include repeated scans with 5, 9, 257 and 1,024 candidate matches. A full safe evaluation can continue outside the lane budget. It cannot be truncated to win a latency target.

## Capacity and synchronization

Planning cases below use decimal storage unless marked KiB/MiB. Include physical queueing, staff, scanner placement and venue evacuation capacity in a separate site assessment.

- **Lanes.** The [20,000-person example](venue-speed.md) gives 64 theoretical active lanes at 2 s headway or 174 active entry points under the cited UK limit, both at twice the 30-minute average and 70% utilization. Apply the lower approved or observed rate. Count entrants even on one party tap. At 35 people/minute per transit lane, a 250 ms decision can fit within a 1.71 s human interval, subject to actual retries and barriers.
- **Concurrency.** Stress one event with 100 staffed devices, each submitting 0.5 decisions/s, and 2,000 simultaneously connected spectator sessions with a 30 s average view interval. That is 50 decision writes/s and about 67 reads/s before refreshes. Sweep 2–4× bursts, one hot seat, contested last capacity and 10 venues simultaneously. Separate live admission traffic from operator displays and backlog uploads. A 20 ms serialized database operation saturates a single thread at a theoretical 50/s before other work. Measure the whole grant. Use site authority or tenant/venue partitioning before saturation. A financial transaction must never be split across posting stores just for throughput.
- **Network budget.** Pre-arm purpose and policy locally. For ordinary entry aim at one client request to present and commit, with one further call for choices or confirmation. Budget 100 ms network RTT, 60 ms verification, 180 ms primary database work and 60 ms dispatch for the 400 ms service budget. Measure internal Worker-to-DB statements and latency separately. A ten-way choice or incomplete page may return pending. Dedicated local transit validation uses zero WAN round trips. Shared TrueTag admission requires an online verifier round trip. Linked collection needs approval per attempt, a provider exchange and asynchronous reconciliation.
- **Reader disk.** 50,000 eligible aliases at a planning 192 B each occupy 9.6 MB before indexes, twice that during bundle change. At 25,000 decisions/day, 2 KiB per envelope and three days of retained backlog need 153.6 MB. With 2× allowance for indexes, local journal and checkpoint, plus two snapshots, budget at least 326.4 MB. Reserve 512 MiB per heavy installation and qualify worst-case 8 KiB evidence separately. Reject new offline mutations at insufficient reserved space, irrespective of list length. Disk capacity never extends the freshness limit.
- **Upload.** 25,000 × 2,048 B is 51.2 MB raw, about 68.3 MB base64 before JSON. At 32 per batch this needs at least 782 requests. At 10 Mbit/s upstream the raw network lower bound including base64 is about 55 s. At 100 ms serialized round-trip overhead per request add 78.2 s. Target less than 5 minutes to durable ingestion on that link, with live decisions retaining priority. Parallelize independent streams only. Verify receipt ordering separately from bandwidth. A fleet of 100 such readers sends roughly 6.83 GB per day before retries. Budget CPU for 2.5 million proofs and indexes per day. Never use one Worker heap for an entire import.
- **Persistence.** At an assumed 1.5 KiB of hot transaction, receipt index and secondary index data per action, 100,000/day adds 153.6 MB/day and 4.608 GB in 30 days. One million/day adds 1.536 GB/day before existing data. At that rate even an otherwise empty [10 GB D1 database](https://developers.cloudflare.com/d1/platform/limits/) has under seven days of capacity. Measure actual bytes with representative documents, trigger effects and indexes. Track growth by tenant and authority. Alert by 60% provisioned capacity, require an executed retention/partition plan by 75%, block new high-volume onboarding at 85%. Keep long-lived ledger lines and evidence out of the shared hot scan store.
- **Issuance.** A nominal one-minute station cycle gives 60 cards/hour before human work. At 70% effective utilization that is 42/hour. Ten thousand cards require about 239 station hours, excluding printing, quality failures and key ceremonies. Choose a bureau or parallel fixtures based on the delivery date.

## Endurance and power

| Carrier | Basis and release rule |
| --- | --- |
| Basic | UID-only has no PassBook write per scan. Test identifier stability, antenna and laminate wear. |
| TrueTag | [NTAG 424 DNA §§2 and 5](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) states 200,000 minimum writes per cell under specified conditions. Dynamic reads consume counter space. Obtain counter-specific endurance and actual increments for NDEF probes, aborted reads and enrollment. Never equate 24-bit counter range to guaranteed write life. |
| DESFire EV3 | [NXP §6](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf) lists minimum 200,000 and typical 1,000,000 cycles at 25°C. Include TMAC, value, head, backup and clearing costs. Obtain effective cycles per committed operation and environmental derating. |
| Java and dual | Require vendor guarantees for the exact NVM technology and licensed application, including VM transaction log, retry protection, counters, directory and wear leveling. No NVM update by the PassBook app on a simple proof. Verify whether the OS itself performs writes. A combined controller's temperature and power budget apply under both workloads. |

Example worst-case design load, 20 mutable operations per day for five years gives 36,500 operations, plus acknowledgements, updates and fault recovery. At three physical writes to the same cell per operation that would consume 109,500 cycles. Require at least 2× headroom against guaranteed **derated** endurance after all overhead, which this example would not meet at 200,000 cycles. Reduce writes, distribute hot state, change product or shorten service life. A validator stress case of 100 daily mutations for five years gives 182,500 logical mutations before amplification. Do not advertise a lifetime from the typical value. Measure minimum and maximum field, reader battery state, antenna offsets, coupling through the issued body, thermal extremes and phone power-management interruptions.

Test at least 10,000 interactions per important reader/profile combination after feasibility, across lots, users and orientations. Report p50/p95/p99, worst case, first-hold success, guided retaps, user dwell, power loss and abandoned attempts with confidence intervals. Require at least 99.5% first-hold success for supported ordinary staffed paths and 99.9% for a qualified fixed lane within the agreed presentation envelope. Record failures in the denominator. No acceptable rate of duplicate monetary posting, silent downgrade, unauthorized grant or cross-tenant evidence release. See [conformance](testing.md).
