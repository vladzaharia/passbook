# PassBook physical credentials

**Production design · 26 December 2026, Pacific time · proposed**

| Document | Read | Use it for |
| --- | --- | --- |
| **1 · Design and architecture overview** | [Illustrated PDF](visual-overview.pdf) · [Markdown](visual-overview.md) | Follow one card, see what fits, compare trust levels and plan a venue. |
| **2 · Technical specification** | [Full PDF](specification.pdf) · [Consolidated Markdown](specification.md) | Review the source traces, contracts, protocols, service rules and acceptance criteria. |

[Edit the cost and venue model](cost-model.xlsx) · [Compare the five card layouts](card-layers.md) · [Physical card designs](card-art.md) · [Five-page proof PDF](cards/card-proofs.pdf)

**E3 Notch** · [Selected mark PNG](symbols/e3-notch.png) · [Mark PDF](symbols/e3-notch.pdf) · [Single-ink vector](symbols/corner/e3-notch-mono.svg) · [On dark stock](symbols/e3-dark-one.png) · [On light stock](symbols/e3-light-one.png)

| Artwork | PDF | PNG |
| --- | --- | --- |
| Card editions | [All proofs](cards/card-proofs.pdf) | [Standard, Buddy and Launch day](cards/collection-1.png) · [Photo ID and tickets](cards/collection-2.png) · [Partner programs](cards/collection-3.png) · [Backs and plain stock](cards/collection-4.png) |
| First eight ideas | [A–H](symbols/nfc-concepts.pdf) | [Dark](symbols/nfc-concepts.png) · [Light](symbols/nfc-concepts-light.png) |
| Corner study | [E1–E8](symbols/corner/nfc-concepts.pdf) | [Dark](symbols/corner/nfc-concepts.png) · [Light](symbols/corner/nfc-concepts-light.png) |
| Buddy study | [B1–B8](symbols/buddy/nfc-concepts.pdf) | [Dark](symbols/buddy/nfc-concepts.png) · [Light](symbols/buddy/nfc-concepts-light.png) |

Use publicly sold TrueTags for routine admission. One person profile belongs to the account and supplies authorized fields to each issuer. Keep one scanner experience and one writer for each change. A group can use a membership and included or separate guest entries together. A single tap never spends an extra ticket by accident.

Design dedicated lanes for **250 ms p95 to a recorded admission**, subject to physical qualification. Existing phones and the ACR1555U put a secure-card trial at **USD 8** in blank media. The two-bench equipment basket for all five profiles totals **USD 267**, including those blanks. No custom factory build is required for the everyday path.

## Technical specification by chapter

| Section | Chapters |
| --- | --- |
| 01 · Direction | [Architecture summary](overview.md) · [Five card diagrams](card-layers.md) · [Physical designs](card-art.md) · [E3 and the symbol studies](nfc-symbols.md) · [Public purchasing baseline](public-supply.md) · [30 decisions](decisions.md) · [Production architecture](architecture.md) · [Existing system and ten traces](existing-system.md) |
| 02 · Identity and entitlement | [Domain model](domain-model.md) · [Physical ID and bearer issue](physical-identity.md) · [One account, one profile](person-profile.md) · [Operator view and change history](operator-history.md) · [ID and passport checks](document-check.md) · [Identity and disclosure](identity.md) · [Profiles and TrueTags](credential-profiles.md) · [Signed offline tag data](offline-tags.md) · [Selection and four-organization example](credential-selection.md) |
| 03 · Cards | [Platform evidence](silicon.md) · [Applet boundaries](applet-architecture.md) · [Java Card](java-card.md) · [Data formats and vectors](card-data-formats.md) · [DESFire](desfire.md) · [Dual cards](dual-card.md) |
| 04 · Readers and issuance | [Automatic discovery](reader-architecture.md) · [iOS](ios.md) · [Android](android.md) · [Desktop and ACR1555U](desktop.md) · [Embedded readers](embedded-readers.md) · [Enrollment and lifecycle](enrollment.md) |
| 05 · Offline services | [Authority and capability matrix](offline-architecture.md) · [Events](events.md) · [Membership and guest entry](party-admission.md) · [Fast venue entry](venue-speed.md) · [Access control](access-control.md) · [Transit](transit.md) |
| 06 · Money | [Prepaid accounts and purse](stored-value.md) · [Linked payments and issuing](payments.md) · [Regulatory decisions](compliance.md) |
| 07 · Personal applications | [Digital signatures](signing.md) · [PIV and VCI](piv-vci.md) · [Post-quantum signing](post-quantum.md) · [Application catalog](application-catalog.md) |
| 08 · Platform integration | [Security and privacy](security.md) · [Repository integration](backend-integration.md) · [Data model and constraints](database.md) · [APIs and bridges](api-contracts.md) |
| 09 · Qualification | [Equipment and supplier questionnaire](procurement.md) · [Costs](costs.md) · [Performance and capacity](performance.md) · [Acceptance tests](testing.md) |
| 10 · Delivery | [Migration roadmap](migration.md) · [Open questions](open-questions.md) · [Evidence and references](references.md) |

## Scope of evidence

The application baseline of the supplied checkout is `06cb6d6fc14f62cf023a2664afa160b1c45c0d92`. The fetched main branch is `0cea716cf562f949d6f1418ce9b21680cfc7fbe3`, the same commit as the previous investigation. Both were inspected. Integration paths target the latter. Existing raw NFC scans stop offline. The offline code roster has narrower guarantees than the proposed card protocols.

This is a design artifact. The specifications, schemas, protocol examples and rollout gates are proposals. Commercial observations are dated. The exact card combination, licenses, RF behavior and acceptance by financial, identity, transport and building operators remain to be qualified.
