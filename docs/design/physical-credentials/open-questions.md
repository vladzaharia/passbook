# Decisions awaiting evidence

These are release gates. A missing answer disables the indicated capability. Other profiles may proceed independently. The [supplier questionnaire](procurement.md) specifies the evidence format and [conformance](testing.md) defines acceptance.

## Before committing to a product

| Owner and decision | Required evidence | Decision until resolved |
| --- | --- | --- |
| Stock owner · which public SKUs are reproducible? | Repeat the exact [retail order tuple](public-supply.md), key handover and installation tests across lots. Require public terms permitting business issuance. | Use only the qualified 424 or existing digital path. Treat combined media as evaluation only. |
| Carrier issuer and card manufacturer · who controls the card? | Named order code, OS build, interface options, licences, issuer and partner domain rights, authority after supplier failure, secure servicing and lifecycle dates. Signed deviation list against [silicon requirements](silicon.md). | No production order. Use development media only with test keys. |
| Card engineering · does the security profile actually fit? | Load and update the largest allowed layout. Prove usable RAM, atomic capacity, simultaneous NVM, P-256, HPKE, S16 in both directions, on-card key ownership, timing and recovery under RF loss. | Reduce declared offline capacity or change build. Do not weaken the authenticated channel. |
| Native licensee and issuer · is the combined version usable? | Exact EV3 option, licensed memory, routing including first SELECT, application rights, Classic disablement, independent key changes and proof of isolation on the same personalized card. | Java-only plus independent operator medium. No cross-environment write. |
| Mobile and device leads · which combinations are supportable? | Recorded iPhone and Android OS/AID outcomes, reader firmware, ACS SDK terms, CCID slot behavior, BLE reconnect tests, SAM and continuous-use results. | Advertise capabilities per qualified tuple. Prefer built-in phones for supported tasks. Require guided retap or station for the rest. |
| Privacy and identity leads · what may a verifier learn? | Data inventory including RF identifiers, response lengths and default applications. Approved retention, issuer and relying-party contracts, subject notices, claim sources and assurance. | Pairwise minimum disclosure. No government identity, public PIV or silent attribute claims. |
| Procurement and finance · what is the delivered cost? | Competing comparable written prices for exact configurations, royalties, minima, bureau, HSM, terminals, recovery, lead time, NRE and renewal. | Treat the [lab budget](costs.md) as the only priced starting scope. |

## Before enabling a service

| Responsible parties | Question and proof | Default if unanswered |
| --- | --- | --- |
| Physical issuer and privacy lead | Can a fixed UID and central proof observer be justified for this audience? Prove private issuer separation, one counter and clear holder choice. | No shared-carrier enrollment until approved. |
| Operations and trust lead | Can this lot accept the exact NDEF layout or E105 permissions, and may readers accept stale or copyable eligibility? | No offline tag record. Use existing authorized alternatives. |
| Profile and proofing lead | Which issuer histories, retention, correction evidence, passport trust sources and commercial rights are approved? | Default to minimum current fields, verified manual correction and no automatic document update. |
| Capacity engineer and site owner | Can the complete lane meet the [250 ms target](venue-speed.md) including durable proof and one group reservation under peak load? | No advertised fast lane. Staff at the lower measured and approved rate. |
| Organizer and venue operator | Which writer owns capacity, ticket and presence at each instant? Verify fencing, recovery, staffing and acceptable stale admissions under realistic outages. | No strict disconnected entry without allocation. No side entrance using stale QR credentials. |
| Property owner, installer and local authority | Which controller, keys, safety states, alarm integration, emergency procedures, accessibility and denial horizon are approved per opening? | No actuation. A verified credential can produce a decision for demonstration only. |
| Transit operator and clearing partners | Which media and keys may be issued? Who sets tariffs, dispute windows, concessions, missing taps and inter-operator liabilities? Obtain end-to-end validation and clearing acceptance. | Closed test network. No acceptance claim for an existing public system. |
| Program owner, ledger operator and counsel | Who holds funds and bears fraud, refunds, cash redemption and stranded allocations? Establish jurisdiction, licensing, permissible backing, controls, independent books and assurance for each channel. | Keep pass units nonmonetary. No prepaid balance or spending delegation. |
| Seller, acquirer and processor | What is the approved transaction classification, mandate text, purpose separation, authentication and dispute handling? Confirm limits and written allocation of deferred loss. | No linked collection without approval. Require explicit customer confirmation on an approved online path. Deferred and express modes stay off. |
| CA, applet vendor and relying parties | Does the supplied applet support fresh NFC 9C signing on the specified reader and middleware? Who trusts the chain and validates historical signatures? | Contact companion only where trusted. No VCI or legally qualified signature claim. |
| Cryptographic engineering and relying parties | Can a purchasable controller generate, retain and use a finalized ML-DSA key at the required interface power and latency, with verified certificate and signature formats? | Independent evaluation. Maintain an accepted classical signer. |
| Site reliability and data owners | What are the measured grant cost, growth, backlog, loss ceiling, retained proof lifetime and recovery point for each deployment? Verify restore without reopening old writers. | Cap scale to the measured envelope. Withhold additional deployments until closure and recovery drills pass. |

Revisit the [decision record](decisions.md) when a named dependency changes. Attach a versioned capability record to the affected product, including supplier evidence, test scope, outstanding exceptions, authorizing party and withdrawal date. Silent firmware, applet or manufacturing substitutions trigger requalification.
