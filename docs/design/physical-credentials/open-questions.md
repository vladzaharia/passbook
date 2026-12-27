# Decisions awaiting evidence

The first gates concern the account holder, each requesting organization and each display that can make a decision. Tag qualification is a separate track. A missing answer disables the indicated capability. Other profiles may proceed independently. The [supplier questionnaire](procurement.md) specifies the evidence format and [conformance](testing.md) defines acceptance.

## Before sharing Person data

| Owner and decision | Required evidence | Decision until resolved |
| --- | --- | --- |
| Account team · which record is authoritative? | Demonstrate one [Person](person-profile.md) per account on creation, linking, recovery and duplicate reconciliation. Distinguish a beneficiary, guardian, purchaser and temporary bearer. | Keep ambiguous links unresolved. A bearer or shared email never creates a personal profile or approval authority. |
| Privacy and issuer leads · which fields can be requested? | Approve the [field catalog](profile-catalog.md), names customers see, legal basis, retention, source and minimum assurance per purpose. Demonstrate a city-only or age-range request without additional fields. Test cumulative disclosures across requests. | Deny unrecognized fields. Require explicit review of higher precision, new purposes, history, exporting or offline use. Default to a threshold when only eligibility matters. |
| Customer experience and security · who can accept or decline? | Verify [customer consent](customer-consent.md) on the regular and 180° Staff device handoff, within the Kiosk journey and in [My passes → Day pass → Sharing](pass-sharing.md). Verify that the card filter changes only the projection. Test explicit refusal, timeout, renewed terms, replay, wrong beneficiary, two devices answering and withdrawal during delivery. | No inferred acceptance. If the shared screen cannot establish the required authority, direct the holder to an authenticated private channel. No new disclosure while waiting. |
| Program owner · what must be checked, and when? | Show necessity, customer alternatives and notice before purchase. Test all four [timing and requirement combinations](pass-sharing.md) including direct issue and first use away from the network. | Default to no request. For new questions start optional at addition. Do not publish a necessary check until supported readers can enforce it. |
| Desk operations · what if a customer already declined a required check? | Verify a private referral and an authorized operator's three options. Test a local addition restricted to the issued pass and card assignment, a fresh customer request and a beneficiary-specific exception with no disclosure. Repeat after reassignment and at a second issuer. | Preserve the refusal. No repeated public prompt, automatic acceptance, change to Person or override of a mandatory check. |
| Site manager · can a shared terminal safely handle the case? | Verify live Manager dispatch, assistance without a claim, local badge and PIN, private entry, fresh customer re-presentation, three-choice parity, one grant, kiosk cleanup and original operator restoration. Make a decision per site and device. | Keep the desk available. Disable local case handling where staff lack privacy, appropriate input, connectivity or authority. |
| Identity and operations · what changes become visible? | Verify ordinary changes reach authorized live views immediately. Check the last successful visit at this location, permitted history and revocation. Set the evidence and authorization rules for administrator corrections and the data visible on printed stock. | Publish authorized ordinary edits without review. Preserve the self-service birth-date lock. Manual verified correction only until [document capture](document-check.md) is approved. |
| Reliability and privacy · how long may a copy exist? | Measure first-party refresh after save, stale destination lag, purge and withdrawal behavior during disconnects. Define retention, audit, deletion, redress and breach response by field and recipient. | Current authorized online reads only. No offline profile cache or external copy without its own authority and expiry. |

## Before adding physical stock

| Owner and decision | Required evidence | Decision until resolved |
| --- | --- | --- |
| Stock owner · which public SKUs are reproducible? | Repeat the exact [retail order tuple](public-supply.md), handover and proof tests across lots. Require public terms permitting business issuance. | Use existing passes, or a qualified Basic or TrueTag for the approved use. No waiting for a combined build. |
| Mobile and device leads · which combinations are supportable? | Recorded iPhone and Android NFC and camera outcomes, reader firmware, ACS SDK terms, CCID slot behavior, BLE reconnect and continuous-use results for each advertised transport. | Advertise capabilities per qualified tuple. Prefer built-in phones for supported tasks. Require guided retap or station for the rest. |
| Procurement and finance · what is the delivered cost? | Written prices for the exact enabled configurations, minima, stock losses, installation, key custody, labor, recovery and support. | Use only the [active tag basket](costs.md) as an equipment estimate. No purchasing dependency for profile and consent design. |

## Before enabling a tag service

| Responsible parties | Question and proof | Default if unanswered |
| --- | --- | --- |
| Physical issuer and privacy lead | Can a fixed UID and central proof observer be justified for this audience? Prove private issuer separation, one counter and clear holder choice. | No shared-carrier enrollment until approved. |
| Operations and trust lead | Can this lot accept the exact NDEF layout or E105 permissions, and may readers accept stale or copyable eligibility? | No offline tag record. Use existing authorized alternatives. |
| Capacity engineer and site owner | Can a dedicated lane meet the [250 ms p95 target](venue-speed.md) with durable proof and a recorded decision for ordinary solo presentations under peak load? Measure preconfirmed groups and interactive consent separately. | No advertised fast lane. Staff at the lower measured and approved rate. |
| Organizer and venue operator | Which writer owns capacity, ticket and presence at each instant? Verify fencing, recovery, staffing and acceptable stale admissions under realistic outages. | No strict disconnected entry without allocation. No side entrance using stale QR credentials. |
| Site reliability and data owners | What are the measured grant cost, growth, backlog, loss ceiling, retained proof lifetime and recovery point for each deployment? Verify restore without creating a second writer. | Cap scale to the measured envelope. Withhold additional deployments until closure and recovery drills pass. |

## Held hardware questions

No order, test campaign or capacity reservation follows from these open questions. A [separate benefit review](hardware-hold.md) must first identify a specific service that the active approach cannot meet. Compare the achievable gain with the least expensive supported alternative, including the cost of changing readers and operating the card over its lifetime. A positive review permits a new decision about evaluation only.

| Owner | Evidence for any later qualification | Position while on hold |
| --- | --- | --- |
| Carrier issuer and supplier | Named order code, OS build, interface options, licenses, issuer rights, authority after supplier failure, secure servicing and a deviation list against [silicon requirements](silicon.md). | No Java Card or DESFire sample or production order. |
| Card engineering | Usable memory, transaction capacity, P-256, HPKE, S16 in both directions, non-exportable key control, lifecycle updates, timing and recovery under RF loss for the exact Java build. | No application, signing or issuance promise based on a chip family. |
| Native licensee and issuer | Exact EV3 option, licensed memory, key and application rights, stock availability and middleware access. On a combined card prove first SELECT, routing, Classic disablement, independent key changes and isolation. | No Java-to-DESFire dependency or shared debit. Maintain the eligible tag and account services independently. |

## Separate services outside the active release

| Responsible parties | Question and proof | Default if unanswered |
| --- | --- | --- |
| Property owner, installer and local authority | Which controller, keys, safety states, alarm integration, emergency procedures, accessibility and denial horizon are approved per opening? | No actuation. A verified credential can produce a decision for demonstration only. |
| Transit operator and clearing partners | Which media and keys may be issued? Who sets tariffs, dispute windows, concessions, missing taps and inter-operator liabilities? Obtain end-to-end validation and clearing acceptance. | Closed test network. No acceptance claim for an existing public system. |
| Program owner, ledger operator and counsel | Who holds funds and bears fraud, refunds, cash redemption and stranded allocations? Establish jurisdiction, licensing, permissible backing, controls, independent books and assurance for each channel. | Keep pass units nonmonetary. No prepaid balance or spending delegation. |
| Seller, acquirer and processor | What is the approved transaction classification, mandate text, purpose separation, authentication and dispute handling? Confirm limits and written allocation of deferred loss. | No linked collection without approval. Require explicit customer confirmation on an approved online path. Deferred and express modes stay off. |
| CA, applet vendor and relying parties | Does the supplied applet support fresh NFC 9C signing on the specified reader and middleware? Who trusts the chain and validates historical signatures? | Contact companion only where trusted. No VCI or legally qualified signature claim. |
| Cryptographic engineering and relying parties | Can a purchasable controller generate, retain and use a finalized ML-DSA key at the required interface power and latency, with verified certificate and signature formats? | No reliance on a new algorithm or card without a separate interoperability decision. |

Revisit the [decision record](decisions.md) when a named dependency changes. Attach a versioned capability record to the affected product, including supplier evidence, test scope, outstanding exceptions, authorizing party and withdrawal date. Silent firmware, applet or manufacturing substitutions trigger requalification.
