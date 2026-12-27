# Conformance and acceptance

**Release rule.** Certify a configuration, including the card order code and mask, personalized options, applet hashes, transport, firmware, driver, OS build, verifier policy and service. Unsupported combinations must fail with the specified user outcome. No hardware, licensed application, processor or operating authority has been qualified by this design.

**Separate releases.** Profile and consent need no new card or reader. Exercise the existing scanner and Lobby on their supported inputs. Qualify Basic and TrueTag independently for physical use. Java, EV3, dual, purse and special signing rows are [deferred experiments](hardware-hold.md). No active launch depends on their equipment, firmware or approval.

## Fixtures and test boundaries

| Suite | Where | What passes |
| --- | --- | --- |
| S — software | Pure decoders, synthetic card transcripts, model-based tests, mocked processor, Worker tests with migrated D1, web and native bridge fixtures | Deterministic bytes, authorization, all legal state transitions, errors and conserved quantities. No network in unit tests. |
| I — integration | Two venue processes and one owning service on separate stores, durable device storage, disconnected clocks, controlled processor test account and test PKI | Recorded crash points, durable results, idempotent recovery and reconciliation at each boundary. No real charges, live PII or production keys. |
| H — hardware | Real provisioned test cards from recorded lots, phones, PC/SC, SAMs, test lock, actuator sensor and reader power control | Trace selected application and observed state through activation, field removal, power failures and recovery. Repeat the same logical fixtures from S. |
| V — external assurance | Supplier, licensed SDK, scheme, controller provider, identity partner, specialist assessor or authorized test lab | Evidence for that exact version, operating procedure and jurisdiction. A simulation or a passing transceive is insufficient. |

Use separate synthetic organizations A–D from [selection](credential-selection.md), duplicate local IDs across organizations, live and test modes, Alice as account owner, Bob as recipient, one unclaimed guest, two linked devices, a second unlinked carrier, two clerks and a revoked installation. Distinguish account, holder, staff badge, passage and attendee. Record the expected subject, selected application and right, proof level, writer, generation, independent approval, pre/post state, receipt, number of door pulses and audit code for each case. Use injected clocks and IDs. Never retain test signing keys in traces.

Preserve the source fixtures under `src/worker/modules/nfc/{sun,tags-sun,tag-keying-torn}.test.ts`, `ntag424/sim/{an12196-conformance,tear,verify-tap}.test.ts`, `src/web/scan/offline/{offline,seal,wipe}.test.ts`, `src/web/scan/platform/reader-runtime.test.ts` and `tools/check-reader-vectors.ts`. Extend beside the owning code. Exercise the same policy vectors in the Worker, native verifier and venue. Freeze JSON fixtures, canonical CBOR, signature verification inputs and expected dispositions. Compare independent encoders. Pin the [synthetic protocol bytes](card-data-formats.md), [Java sequences](java-card.md) and [native file offsets](desfire.md). A test report must identify the card, firmware and standards revision to which it applies.

## Public stock and optional offline records

Pin the exact [public order codes](public-supply.md) and delivery terms. Repeat with an adjacent variation. A retail listing, successful load or chip-family match cannot establish production rights. Require lot and installed-state evidence.

| Case and suite | Expected result |
| --- | --- |
| H · GoToTags `8QYX4QLEZU` and `3E89WNJZVY` | Confirm NTAG213 and NTAG 424 DNA independently. Check CC, locks, capacity, stable UID, commissioned file settings, first verified read and public link. Keep identifier-only and dynamic products separate. |
| H/V · ABC RFID `ABC004035` | Confirm real EV3 8K, free space after applications, administrator control and usable licensed reader path. A 16K listing gives no capacity to this lot. |
| S/H/V · Dangerous Things J3R180, [bounded build](java-card.md) | Prove eight audiences, sixteen pooled rights, two journal owners and the full 161,792 B budget including reserve. Exercise rotation, full journals and the next overflow. No purse AID, no silent loss of a right, no control of another issuer. |
| H/V · MoTechno `NXP.J3R452.DI` 4465 versus 4464, Dangerous Things `80060017-03` versus Plus | Require the ordered security channel, usable installation rights and measured memory. No DESFire inference for 4465. Keep the EV3C comparison sample out of the full build if it cannot fit the core. Never erase a licensed preload to claim fit. |
| S/H · [Static v1/v2](offline-tags.md), Type 2 factory metadata, torn writes | Keep the URL and lock TLV. Require 137/144 B for one handle/entry on the illustrated 213. Refuse a second, an overrun or a changed layout before writing. Compare exact read-back before activation. |
| S/H · Dedicated 424 E105, one/six/seven entries, changed padding or key custody | Six fit, seven fail. Check authorized writes, unused zeros and independent signatures. A terms update cannot clear SUN state. Shared stock stays protected. A changed E104 layout never enters the 87-byte lane. |
| S/I · Missing catalog, bad signature, stale list, unknown clock, copied static record, delayed SUN result | Fail closed on missing required evidence. No secure-to-static fallback. A permitted static decision stays Basic. Open the sealed tag envelope separately and keep `t:…` out of code lookup. Duplicates add no effect. |

## Presentation, identity and domain boundaries

| Case and suite | Expected result |
| --- | --- |
| S/H · Supported Basic UID lengths, leading zero, byte order, NDEF absent or empty, stable and changing IDs | Exactly the existing normalization or an explicit unsupported result. A rotating ID cannot be enrolled as a stable identifier. No secure classification. |
| S/H · TrueTag valid reads with a counter gap, equal counter, lower counter, corrupt dynamic field, absent keyset, static signed bytes alone | Only a verified newer message may claim freshness in that verifier's scope. A stale race has one winner. No downgrade, second parse as a code or binding side effect. |
| S/H · Existing tag to pass, user assignment, four active associations, fifth association, undo, return, different tenant and mode | Legacy caps and authorization remain. The new selector traverses the complete authorized set or returns an explicit incomplete result. No cross-tenant discovery. |
| S/H · Barcode, QR, Apple/Google Wallet codes, permitted VAS and scanner PIN | Existing supported paths keep behavior, diagnostic classification and authority. No new promise that every client decodes VAS. An ordinary scan cannot discover a certificate or generate a charge. |
| S/I · Index position 5, 9, 33, 257 and 1,024, including paid before free and a stale index | Match the specified beneficiary including the fifth and ninth eligible choice. No spend on a partial list, stale cursor, unproved absence of included coverage or an expired quote. |
| S/I · Two identical tickets, two reserved seats, two devices, door bounce, late guest | Repeated intent returns one result. Different seat requires consent. Two admissions require two effects. Atomic group failure consumes neither seat. Per-ticket refund and re-entry histories remain separate. |
| S/I · Legacy QR already admitted locally, list expired, queue pending, delegation requested, late upload | Hold the unit until all earlier decisions reconcile. Expiry alone cannot make it available. A late conflict is an incident. |
| S/I · Old client passes a paid `passId` after a new included membership appears in row 9 | Recompute with current revision and full coverage. No implicit debit. Omit oversize legacy count and pass lists. |
| S/I · Race with event closure, scanner unpair, staff sign-out, mode change, role loss, template edit, pass removal, transfer, binding rotation or last capacity slot | A stale selection cannot commit. At most one winner for the last unit. Audit the reason without disclosing the losing person's identity. |
| S/I · A staff door, B guest, C trip, D experience and one age check | Each verifier sees its authorized audience only. No personal name, date of birth or global carrier handle in an age-threshold result. B suspension leaves A, C, D and the personal key unchanged. |
| S/I/H · Lost carrier, new card, renewed certificate, returned loan and ownership change | New keys and generations. Old authority expires or is denied, unresolved rights stay reserved. Prior owner's history and signing PIN never move. No release of blank stock until authenticated reset evidence. |
| S/I · Legacy offline list, raw NFC, roster too large, rule, zone or value setup | Existing compatible code list only. Raw tag still yields `TAG_OFFLINE` without new authority. No silent offline value change. Old queued evidence uses its original verifier and disposition format. |

## Shared issuer and high-volume entry

| Case and suite | Expected result |
| --- | --- |
| S/I/H · [Shared stock](public-supply.md), issuer A, issuer B, legacy tag, duplicate owner claim | One private issuer record and one current assignment. Independent approved relationships, distinct aliases. A tap alone cannot claim stock. Ordinary tenant, API key, generic scan and public link cannot consume private stock or reveal other affiliations. |
| S/I · Same message raced at A and B, identical retry, changed digest or later lower counter | One conditional advance of the issuer's `nfc_tag_sun` head. Only the original authenticated step recovers its exact result without extending expiry. No second claim or tenant-local replay window. |
| S/I · Wrong audience, reader, mode, writer generation, expired verdict, withdrawn relationship or successful verifier followed by lost response | Reject a mismatched or stale verdict. Recover any old decision first. Redeem a valid scoped verdict once. A spent counter alone never proves admission. Removing B leaves A active. |
| I/H · [Fixed USB lane](venue-speed.md), ACR1552U and owned ACR1555U | Trace three card commands and the observed UID from this activation. One exact E104 image. No hold-time WAN, speculative reads, VAS or write. Cue removal before approval. One card left in the field never advances a second visitor. |
| I/H · WAN loss after delegation, counter storage lost, two site leaders | Stop shared-card authentication. Accept dedicated stock only with commissioned local proof and active exclusive rights. Refuse a stale counter authority or minority writer. Never export platform keys. |
| S/I/H · [Party](party-admission.md) of member plus two, one included unit and one independent pass | Preconfirmed plan commits one transaction, three places and three independently authorized passages. At two free places commit none. An ordinary solo tap or staff count alone spends no guest benefit. |
| S/I/H · Last monthly guest raced across gates, sponsor leaves, jam after one passage, lost reply, retention cutoff | At most one allowance debit for the final unit. Preserve unresolved capacity. Fence unreleased dependent commands. Recover remaining units individually. Retention and replay cannot reset visit or period limits. |

**Lane qualification.** Use the [three cumulative timing gates](performance.md) on the same attempts. At least 10,000 routine presentations per important configuration, at least 99.9% first-hold success for a qualified fixed lane. Report both percentiles at all milestones, misses, removal, actual passage interval and diverted arrivals. Repeat preconfirmed groups, network delay, counter contention, record-size changes, hot capacity, lost acknowledgments and sustained event load. A faster removal cue cannot compensate for a late durable decision.

## Private profile, history and correction

| Case and suite | Expected result |
| --- | --- |
| S/I · [Profile](person-profile.md) edit, two subscriptions, out-of-order updates, withdrawal or transfer | Current authorized read after commit, no repeat approval for an existing share, no stale overwrite. A withdrawn relationship blocks new access and stale delivery. Account owner, child, recipient and guest stay distinct. |
| S/I · Two first birth dates, deletion, import, recovery, disputed correction | Exactly one first save. No self-service reset. Require a current authorized correction with independent review for conflict or dispute. Preserve the lock and revoke superseded age grants. An age-only recipient gets no date or history. |
| S/I · [Last visit](operator-history.md), new reader at same site, another branch, failed scan, undo and duplicate entry | Use the previous qualifying visit for that beneficiary and scope. Advance once at the configured commitment or witness point. No comparison across branches, ambiguous order or transferred relationships. |
| S/I/H · Multiple photo edits, closed Name row, keyboard opening, delayed thumbnail, rapid customer switch | Current image plus permitted prior versions. No former name in payload or accessibility tree until authorized opening. Suppress unauthorized labels. Clear prior content on change or lock. No history on a public screen or dependency for ordinary entry. |
| S/I/H · [Document action](document-check.md), tenant admin, kiosk, stale case, wrong subject, device lock or interrupted response | Only a fresh authorized identity administrator and device may apply the bound field revisions online. Cancel capture on context loss. Recover a committed result once. No automatic portrait import. |
| S/H/V · PDF417 separators, unsupported versions, duplicate symbol, TD3 ambiguity, passport RF loss, stale roots, altered data group | Preserve bytes on device. Reject ambiguous fields. Optical parsing and chip access confer no issuer verification. Require authorized current trust and integrity for every used group. No automatic weaker retry. |
| S/I/H · Synthetic markers during separate document capture | No raw ID data in normal camera, badge, wedge, kiosk, native bridge, browser, pending or offline queue, telemetry, crash report, public API or webhook. Only approved correction fields and minimized case evidence reach the private service. |

## Customer choice and manager acceptance

Use synthetic beneficiaries with two registered cards and one unrelated bearer. Run the same cases against handheld, Operator, Lobby and the private portal wherever permitted. No step grants authority simply because the interface renders. The [screen proofs](consent/screens.pdf) set the visual reference.

| Boundary | Exercise and required result |
| --- | --- |
| Pass and account | Same issuer, two memberships, two seats and two beneficiary slots. One pass without plastic. An unrelated card with no eligible pass. Accept for only one pass. The other requests stay independent. No private content in the public pass, cached seed, SDK or event. |
| Card filter and primary | Select a secondary while another is primary. Counts deduplicate a user and pass binding. Change primary in two tabs with one revision. Only one wins. No entitlement, payment, grant or live selection changes. Loss clears preference. Body tampering and cross-account aliases fail closed. |
| Beneficiary continuity | Attach, unlink and reattach with identical owner and unchanged generation. A new relationship is required. Block release during pending transfer. Rotate the same user's code. Old presentations fail. Only continuing pass terms can survive. |
| Cross-channel | Cards 4821 and 6672 present the same pass. One request and one redemption budget, including approved Wallet. A race returns private values once. A new card cannot enter a named set. A local answer on 4821 never satisfies 6672. |
| Search and cost | Put the intended pass fifth, ninth and beyond a page. Never query another pass’s fields, change the chosen benefit after refusal or fall back to a paid ticket. With no check policy, assert zero extra Person reads or radio exchanges. |
| Software, terms | Exact name, age range, age, threshold, birth date, email, address and city are different outputs. Prevent inference by repeated thresholds. Test birthdays in the policy zone. No grant expands after a profile edit. |
| Family access | Two eligible children, separate scopes and one unrelated beneficiary. Require explicit authorized choice. Revoke delegation between preview and acceptance. Reject stale generation, role, subject and policy. A delegated reviewer gets no owner inventory or ordinary pass access. |
| Digital-only recovery | After a refusal, verify Wallet or an authenticated attended handoff for a single reset or permitted skip. No manual card-only action. Reject replay, another pass or an unverified static read. |
| Browser and real devices | Upright and 180°, safe areas, portrait and landscape, 320 CSS px, zoom, screen reader, switch and keyboard. Same recipient, retention, fields and reachable Accept and Decline. No public values, staff actions, auto-accept, competing input or leaked keystrokes. |
| API and shared-device interaction | Copied Basic or a genuine stolen tag plus Accept alone releases nothing. Private confirmation, or a current limited delegation where allowed, binds the exact output revision. Verify a one-time private display, outcome and lost response. |
| API and race tests | Stop without login. Test bounded hold across surfaces. Decline as holder, rotate aliases, change reader, use second card, change policy label and try again. No new question for the same check. Reset once, decline again or let it expire. No automatic re-prompt. |
| Staff alternatives | On both Operator and manager sheet, verify action parity, blank manual entry, assignment-only retrieval, renewal, transfer, skip across eligible cards only, audit and mandatory check refusal. No chip or Person changes. |
| Approval layout | On 320 × 568, 390 × 844, tablet and desktop verify title clearance, all keys and separate Cancel. Compare key rectangles after a retry. Require no shift at normal text size, accessible retry text, reachable actions when zoomed, correct focus return and private digits. |
| Two paired devices | Call, fold, claim, arrive, cancel, release, late response, notification failure and duplicate submission. Desk-only staff and requester cannot claim manager dispatch. No arrival promise on availability alone. Reject note injection and key collisions. |
| Staff privacy | Enter through the hotspot after calling. Preserve the independent case across guest wipe. Challenge badge-only sessions for PIN. Customer card after badge goes only to case-open. End staff privileges, restore the requester or empty Lobby and verify clean home. |
| Failure and expiry | Disconnect during review, change device binding, transfer card, revoke manager mid-form, crash after grant spend, race desk save against skip. One authorized receipt or no write. No private pending data in offline scans, logs, public feeds or mirrors. |
| Reader qualification | Use two real cards and an authorized test verifier to exercise one-use SUN reservation, second-reader replay, cancellation, late counters and clean retap. No consumption of the same read by both presentation and admission. |

### Regression points in the existing scanner

Extend these suites. The existing tests cover the base systems. The expected profile outcomes in this table are proposed acceptance criteria.

| Existing suites under `src/` | Add this assertion |
| --- | --- |
| `web/scan/ui/approval-dock.test.tsx`, `result/{use-badge-override.test.ts,override-trays.test.tsx}` | Show the existing badge and PIN trays. A valid profile response arms only re-presentation. No implicit act, undo, auto-redeem or shared code. Keep existing act and undo behavior unchanged. |
| `web/scan/input/{claim,badge-flow-ends,badge-flow-retry}.test.ts` | Hold the badge across claim changes. Replay with a changing message, then remove and present the customer card. Accept one fresh customer read on the matching epoch. Never route a badge to admission. End the claim on every close or error. |
| `web/scan/input/wedge-field.test.tsx`, `kiosk/screens/{kiosk-stage-input,guest-panels-privacy,kiosk-keyboard}.test.tsx` | Mix intentional entry, composition, keyboard navigation, reader bursts with Enter, focus changes, PIN pads and a delayed native callback. Restore the correct draft without network requests or accidental approval. Check rejection on unsupported hardware. |
| `web/scan/kiosk/screens/{walkin-panel,walkin-agreement,staff-panel}.test.tsx` and `kiosk/reduce-badge.test.ts` | No new mandatory guest fields, no signature reuse. Preserve guest Back and keyboard behavior. Clear the guest on staff takeover. Sign out without unpairing. Test a manager who arrives after the guest screen expires. |
| `worker/modules/scan/{override-flow,override-hardening,override-spend,override-approvals}.test.ts` | Cross every grant kind with every consuming endpoint. Reject wrong kind, requester, assignment, site, revision and terminal. Race two opens and saves. Only one presentation and event. Receipt-only authority cannot open, reset, skip or release. Check disown and generic receipt privacy. |
| `worker/modules/scan/{badge-kiosk-sign-in,guard-kiosk-paused,kiosk-approval,badge-flow-fences,badge-flow-policy}.test.ts` | Omit the PIN hint, use PIN-free policy, change badge generation or pause at save. No profile write. Keep the existing `kiosk_admit` isolated. Require fresh authorization even on a direct private route. |
| `worker/modules/scan/{help-approval,help-claim-release}.test.ts`, `web/scan/help/use-call-manager.test.ts` | Reject self-claim, forged manager routing, unauthorized handling and replay. A claim never releases data. The manager may still attend in person without a claim. |

## Physical issue and identity cards

| Fixture | Required outcome |
| --- | --- |
| S/I · Reserved SUN handover, expired job, conflicting evidence or simultaneous admission | One conditional advance and private job result. No handover verdict can enter. The same valid job recovers once. Reject a simultaneous scan before activation and replay after activation. |
| S/I · Portal pairing, captured lane challenge, already active solo tap, wrong presenter, cancellation or two readers | One paired lane can arm, never both solo and group. Match actual proof and atomically spend the whole confirmed plan once. No admission on mismatch. Expire the intent and require a fresh presentation. |
| S/I · Unassigned seat, account binding, two competing orders or tenant crossover | A bounded bearer issue may bind the exact unassigned ticket. Reject a user binding without an active owner. Only one order can reserve that stock and seat. The buyer and other tickets never appear. |
| S/I · Claim by tap, time expiry, old QR, converted bearer, used ticket or offline lease | A tap alone never conveys recovery. Require separate evidence, quiesce existing authorities and transfer only remaining units. Spent stays spent after a replacement, owner change or delayed upload. |
| S/I · Display-only photo, revoked print grant, changed photo before inspection, lost photo, linked badge or private lookup | Refuse or quarantine. No initials or fallback, no leakage to the printer. A print must match its pinned approval. NFC-only output creates no `pass_prints` row, secret, code or pass rotation. |
| S/I · Name or photo changed after delivery | Current authorized staff view reflects it immediately with authorized history, old impression flagged. Require exchange only for a use requiring current printed identity. Unrelated rights remain intact. |
| I/H · Printer timeout, duplicate physical copy, jam, wrong side, crash after print | Recover one job by reference. Quarantine unknown or uninspected stock. Reconcile and record destruction before issuing again. Printing alone never activates the pass. |
| H/V · Stock and die proof, dark and light, E3-only, co-brand, all approved language sets | Verify artwork against [card editions](card-art.md), QR exclusion, mark gaps, issuer permissions, physical text, chip clearance, antenna performance and first-tap legibility after lamination. Reject overflow, unexpected platform identifiers or lost required fields. |

## Transport and provisioning

Run Basic and TrueTag through each active supported transport. Exercise the other three profiles only inside a reopened study. Also test a profile that the transport does not support. Use the oldest and newest supported builds and a firmware below the minimum. For the two combined environments capture the first selection visible to the host, explicit reselection, order reversal, field reset and independence of state.

| Transport and suite | Required observation |
| --- | --- |
| H · Built-in iPhone | Configured AID order with both applications, NDEF-first and OS-selected cases. Verify actual Core NFC object type and initial selection. Exercise expiry, user cancellation, multi-tag restart and session invalidation. No stale continuation. |
| H · Built-in Android | Reader mode and NDEF discovery with and without the skip flag. Verify IsoDep lengths, local timeout, VAS intent separation, pause/resume, lost tag and USB detach. No double delivery to the bridge. |
| H/V · ACR1555U on Android USB and desktop PC/SC, test BLE on each licensed stack independently | Distinguish contactless and SAM slot capabilities. Verify command/response boundaries, reader removal, reconnect and supported firmware. Missing SDK or slot capability stays disabled. |
| H · Windows, macOS and Linux service, contact reader, second RF reader | Contact-only operations use ID-1 contact hardware. Authorize only paired origins, users, reader and purpose. An unpaired origin and a stale process cannot start a job or receive prior results. No arbitrary APDU interface. |
| H/V · Embedded reader, door controller, kiosk and transit lane | Qualify mutual authentication, SAM reset, protected reader-to-controller link, enclosure and local policy. A physical sensor distinguishes a decision from delivery. No unlock on reconnect. |
| S/H · Two cards, interrupted discovery, unsupported AID, known secure component offline, failed proof, ambiguous collision | Require one card. Only explicitly permitted absence can advance discovery. A failed secure branch never succeeds as Basic. Guide the second tap after reset with the original pending intent. |
| S/H/V · Key injection, GP installation, issuer enrollment, NTAG programming and partial dual issuance | Cut power after each step including final success before backend update. Read authoritative progress or quarantine. No duplicate key, premature activation, unverified destructive restart or assumption that both sides succeeded. |
| S/H/V · Full storage, journal full, old applet, unknown protocol field or partial upgrade | Refuse incompatible writes before changing state. Preserve unresolved receipts, unrelated issuers and old verification. Activate updated code only after compatibility and recovery tests. |

## Faults and the expected durable state

For every mutating operation interrupt immediately before and after intent persistence, RF command, internal card commit, receipt persistence, customer display, actuation, upload, posting and each acknowledgement. Repeat from another authorized device where supported. Verify evidence after restart before issuing a new command. These are proposed functional tests with synthetic credentials under issuer control.

| Case and suite | Expected result |
| --- | --- |
| S/I/H · Cold start with valid protected state, restart with lost clock, restored snapshot, missing journal or full disk | Resume only an authenticated complete state. No new authority after rollback or uncertain time. Preserve recoverable receipts. A freshly installed client requires online commissioning. |
| S/I · Unknown writer after timeout, Wi-Fi partition, standby without quorum, return of WAN before delegation closes | No automatic failover to cloud or an independent terminal. Continue only within a provable exclusive allocation, a nonexclusive grant or a documented risk policy. |
| S/H · Interrupted installation across revisions 40–43, new issuer trust, slot reuse or replay of a prior management step | Only the commissioned target and pinned role can advance. One revision per persisted step. READ JOB leaves it unchanged. Replaying the same accepted operation cannot install another key or create a second balance. |
| S/I/H · Frozen right inventory of 0, 1, 16, 17, 32 and 48 records. ACK between pages. | Verify one immutable digest, sorted pairs, complete page count and verified final amounts. Stop release on a missing page, changed count, incompatible freeze or unsigned report. |
| S/I/H · Interrupted purse load, old delayed command, delivery proof lost | Keep funds reserved. Release only on proved non-delivery or protected cancellation with advanced generation. A previously issued activation cannot revive a cancelled allocation. |
| S/I/H · Lost response after debit, crash before approval, same reader or different reader | Recover original transaction under a fresh authorized session. One balance decrement, one receipt and at most one delivery. Absent proof keeps the operation pending. No fallback tender. |
| S/I/H · Two disconnected tills sharing the same card | [Worked amounts](stored-value.md) give 1,750 cents after A. A new 2,000 request fails. In the alternative 1,000 sale, B leaves 750, uploads counter 2 first and cannot cause posting across gap 1. |
| S/I · Phone, Java, native and online requests against the same funds | The same 3,000 reserve cannot be acquired twice. Spendable online is 2,000 at activation. The dual card's other component and the phone cannot debit that slice. |
| S/I · Receipt repeated, mismatched digest, skipped number, stale device, lost ACK, old authority closed | Same digest returns durable disposition. Conflicts isolate the stream. A gap holds settlement. Intake accepts evidence for review without reauthorizing an old device. |
| S/H · Disconnected later tap after prior upload | An authorized station wraps an authentic issuer checkpoint for the fresh card session. Clear only a proved contiguous prefix. Old session wrapper or wrong generation makes no change. |
| S/I · Lost reader with outstanding rights or missing card after refund | Revoke new grants. Reserve the unknown tail. Replacement starts with a new generation and no reassigned unproved amount. Adjudicate late receipts under their original authority. |
| S/I · Processor timeout, authentication required, decline, withdrawn agreement, duplicate webhook or out-of-order refund | No inferred bank approval. Poll the same payment on the same account. Authenticate when required. No automatic second source. One refund cap per original payment. Unrelated merchandise never issues a ticket. |
| S/I/V · Deferred obligation above limit, revoked agreement discovered later, failed collection or disputed payout | Refuse excessive risk. No automatic debit on a new method. Record merchant exposure and notice. Reconcile debt, reversal and dispute separately. Repeated settlement cuts claim each payable once. |
| S/I · Worker replay, queue redelivery, dead letter, site delta out of order, provider success before local commit | Replay durable messages by original key. Restore complete signed snapshot on a delta gap. Reconcile provider success exactly once without dropping or re-creating the obligation. |
| S/I/H · Two gates at capacity, two isolated doors, rejected seat, sensor jam, accessible exit and controller failure | Conserve assigned capacity and stock, preserve actual passage separately. No universal occupancy claim in isolation. Validate emergency behavior with the property authority. |
| S/I/H/V · Distance tap-out before tap-in upload, missing exit, concession expiry, transfer across operators, inspection | Preserve both observations, reconstruct within the specified ordering policy, allow a correction and avoid duplicate charges. Inspection never starts or closes a trip. |

## Collection authority per attempt

Use synthetic merchant accounts and the [payment protocol](payments.md). Assert a unique [payment approval](database.md) per distinct provider attempt, at most one unresolved attempt per order and at most one successful collection. A transport retry or provider authentication continuation stays on the same attempt.

| Case and suite | Expected result |
| --- | --- |
| S/I · Linked method changed after approval, wrong customer, currency, amount or merchant account | Never substitute the current default. Require the exact approved agreement revision and method. If the provider reports a different charged method, withhold fulfillment and reconcile the possible charge. |
| S/I · PaymentIntent awaiting authentication, simultaneous Checkout request, timeout and late success | Resume the same intent. No second channel while unresolved. A completed Session with pending asynchronous payment is still unresolved. Close the prior attempt before a new approval. |
| S/I · Explicit “Choose at checkout” after final failure | Distinct approval for that fixed order, seller and hosted channel. Reconcile the actual Session, method and successful capture. No inherited linked-method selection, express consent or permission to save. Never issue a ticket through the unrelated inbound recipe. |
| S/I/V · Express disabled, ordinary entry tap, USD 12.50 against the example USD 10 cap | No automatic charge. Require explicit purchase approval. Reject missing holder verification or unapproved processor configuration even below the cap. |
| S/I/V · Optional scheduled merchant-initiated collection disabled, recurring dues, disputed notice, expired method, cancellation or duplicate scheduler tick | Disabled by default. Only an approved program with valid mandate, occurrence, notice, method, limits and fresh per-attempt authority can collect without a scan. One occurrence per period across revisions. Stop new attempts on cancellation. |
| S/I/V · Deferred order later presented for payment, declined scheduled collection | Delay alone confers no merchant-initiated authority. Preserve the obligation, record required notice and waiting period. A returning customer needs a new customer-initiated approval after prior closure. Never silently rebill. |

## Personal operations and release evidence

- **S/H/V.** Cancel before consent, provide an incorrect PIN or, only for a VCI pairing profile, a wrong pairing code on dedicated test credentials, remove from field, renew and revoke a certificate. Enforce retry policy with no automatic resubmission. Establish a new secure session and authorization after field loss. Prove a fresh `9C` signature for two different approved digests, check the expected public key independently and distinguish trust failure from mathematical validity. PIV login, contact signing, authenticated SCP11b for private token NFC and NIST VCI each have separate results.
- **S/H/V.** Transport a full [ML-DSA](post-quantum.md) public key, certificate chain and signature at each negotiated size, including the shortest final fragment. Require exact total length, no duplicate or missing fragment, independent standards-based verification and explicit hybrid policy. Verify that no seed or private key can leave the device. An implementation that signs outside the card cannot qualify as an on-card signer.
- **S/H.** Verify the initial OPEN on the radio contains no private right, seat or claim ID. A sealed RIGHTS response must match both the fresh request and exact requested set. No second query or mutation of another set.
- **S/I/H.** Capture audit, telemetry, processor events, support exports, caches and UI for every negative path using synthetic fixtures. Fail the build for unauthorized global identifiers, unmasked sensitive fields, secret material or a business effect without a traceable principal. Test card loss and independent issuer revocation through each permitted freshness boundary just before, at and after expiry.
- **I/H/V.** Apply [performance gates](performance.md) and [lot acceptance](procurement.md). Publish the compatibility tuple, evidence reference, denominators, incomplete cases, confidence intervals, loss budget and authorizing parties. No production promotion on a duplicate monetary effect, unauthorized disclosure, unsafe actuation or silent downgrade. Requalify the affected combinations after a change of chip, firmware, OS, reader policy, applet, key role, bureau or operator contract.
