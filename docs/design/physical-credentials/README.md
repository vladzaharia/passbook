# PassBook physical credentials

**Production design · 27 December 2026, Pacific time · proposed**

| Document | Read | Use it for |
| --- | --- | --- |
| **1 · Design and architecture overview** | [Illustrated PDF](visual-overview.pdf) · [Markdown](visual-overview.md) | Follow one card, see what fits, compare trust levels and plan a venue. |
| **2 · Technical specification** | [Full PDF](specification.pdf) · [Consolidated Markdown](../../research/physical-credentials.md) · [Page index](specification.md) | Review the source traces, contracts, protocols, service rules and acceptance criteria. |

[Edit the cost and venue model](cost-model.xlsx) · [Compare two active and three deferred layouts](card-layers.md) · [Physical card designs](card-art.md) · [Five-page proof PDF](cards/card-proofs.pdf)

**E3 Notch** · [Selected mark PNG](symbols/e3-notch.png) · [Mark PDF](symbols/e3-notch.pdf) · [Single-ink vector](symbols/corner/e3-notch-mono.svg) · [On dark stock](symbols/e3-dark-one.png) · [On light stock](symbols/e3-light-one.png)

| Artwork | PDF | PNG |
| --- | --- | --- |
| Card editions | [All proofs](cards/card-proofs.pdf) | [Standard, Buddy and Launch day](cards/collection-1.png) · [Photo ID and tickets](cards/collection-2.png) · [Partner programs](cards/collection-3.png) · [Backs and plain stock](cards/collection-4.png) |
| First eight ideas | [A–H](symbols/nfc-concepts.pdf) | [Dark](symbols/nfc-concepts.png) · [Light](symbols/nfc-concepts-light.png) |
| Corner study | [E1–E8](symbols/corner/nfc-concepts.pdf) | [Dark](symbols/corner/nfc-concepts.png) · [Light](symbols/corner/nfc-concepts-light.png) |
| Buddy study | [B1–B8](symbols/buddy/nfc-concepts.pdf) | [Dark](symbols/buddy/nfc-concepts.png) · [Light](symbols/buddy/nfc-concepts-light.png) |

**One profile per account. Sharing belongs to the issued pass.** A customer reviews a request once for the pass, sees where the permission applies, and can withdraw it. A physical card can present several passes. Name or photo edits reach active, authorized views immediately. Each request can be required or optional and appear when the pass is added or at first scan. Declining a required check directs the customer to staff. An optional choice never holds up entry. A manager can come to the same scanner or kiosk and resolve the check there.

[Issuer settings](consent/timing.png) · [When the pass is added](consent/when-added.png) · [After the decision](consent/added.png) · [At first scan](consent/first-use.png) · [Optional receipt](consent/receipt.png) · [On a scanner](consent/optional-scanner.png) · [In Lobby](consent/optional-kiosk.png)

[Customer and staff screens · 27 pages](consent/screens.pdf) · [Account](consent/profile.png) · [Issued pass](consent/pass-detail.png) · [Scanner](consent/scanner.png) · [Facing the customer](consent/rotated.png) · [Lobby](consent/kiosk.png) · [Card filter](consent/sharing.png) · [Operator](consent/operator.png)

[Manager handoff in four screens](consent/manager.png) · [Approval layouts](consent/approvals.png) · [Lobby PIN](consent/kpin.png) · [Manager on the kiosk](consent/kchoice.png) · [Lobby guest entry](consent/guest-input.png) · [Call, verify and return the device](on-device-manager.md)

**Use the current scanner.** Extend the [badge override](on-device-manager.md) for a manager helping signed-in staff. In Lobby, use the existing staff sign-in. Customer decisions use the [guest panel and input controls](customer-consent.md). The manager can approve one review. Only the customer can permit profile sharing.

**Two active NFC families.** Keep Basic for low-risk uses. Use publicly sold NTAG 424 DNA media for TrueTags. Physical inventory starts empty. [Compact v1](offline-tags.md) is the sole signed offline format. A normal tap uses one eligible benefit. A member can bring a guest in one confirmed transaction. Aim for a **250 ms p95 recorded admission** on qualified lanes. This is a target.

The profile trial needs **USD 0** of incremental hardware on existing devices. Ten TrueTag blanks cost **USD 8**, or **USD 11** with ten Basic tags. The optional two-reader basket totals **USD 79** before delivery and tax. [Java Card, DESFire EV3 and combined cards are on hold](hardware-hold.md). Their technical studies remain available separately.

## Technical specification by chapter

| Section | Chapters |
| --- | --- |
| 01 · Direction | [Architecture summary](overview.md) · [Five card diagrams](card-layers.md) · [Physical designs](card-art.md) · [E3 and the symbol studies](nfc-symbols.md) · [Public purchasing baseline](public-supply.md) · [30 decisions](decisions.md) · [Production architecture](architecture.md) · [Existing system and ten traces](existing-system.md) |
| 02 · Identity and entitlement | [Domain model](domain-model.md) · [Physical ID and bearer issue](physical-identity.md) · [One account, one profile](person-profile.md) · [Field catalog](profile-catalog.md) · [Sharing on an issued pass](pass-sharing.md) · [Customer consent](customer-consent.md) · [Desk options](staff-exceptions.md) · [On-device manager](on-device-manager.md) · [Consent protocol](consent-protocol.md) · [Operator view and change history](operator-history.md) · [ID and passport checks](document-check.md) · [Identity and disclosure](identity.md) · [Profiles and TrueTags](credential-profiles.md) · [Signed offline tag data](offline-tags.md) · [Selection and four-organization example](credential-selection.md) |
| 03 · Deferred card research | [Why these are on hold](hardware-hold.md) · [Platform evidence](silicon.md) · [Applet boundaries](applet-architecture.md) · [Java Card](java-card.md) · [Data formats and vectors](card-data-formats.md) · [DESFire](desfire.md) · [Dual cards](dual-card.md) |
| 04 · Readers and issuance | [Automatic discovery](reader-architecture.md) · [iOS](ios.md) · [Android](android.md) · [Desktop and ACR1555U](desktop.md) · [Embedded readers](embedded-readers.md) · [Enrollment and lifecycle](enrollment.md) |
| 05 · Offline services | [Authority and capability matrix](offline-architecture.md) · [Events](events.md) · [Membership and guest entry](party-admission.md) · [Fast venue entry](venue-speed.md) · [Access control](access-control.md) · [Transit](transit.md) |
| 06 · Money | [Prepaid accounts and purse](stored-value.md) · [Linked payments and issuing](payments.md) · [Regulatory decisions](compliance.md) |
| 07 · Personal applications | [Digital signatures](signing.md) · [PIV and VCI](piv-vci.md) · [Post-quantum signing](post-quantum.md) · [Application catalog](application-catalog.md) |
| 08 · Platform integration | [Security and privacy](security.md) · [Repository integration](backend-integration.md) · [Data model and constraints](database.md) · [APIs and bridges](api-contracts.md) |
| 09 · Qualification | [Equipment and supplier questionnaire](procurement.md) · [Costs](costs.md) · [Performance and capacity](performance.md) · [Acceptance tests](testing.md) |
| 10 · Delivery | [Migration roadmap](migration.md) · [Open questions](open-questions.md) · [Evidence and references](references.md) |

## Scope of evidence

The supplied checkout started at `06cb6d6fc14f62cf023a2664afa160b1c45c0d92`. The technical chapters trace that checkout and main at `0cea716cf562f949d6f1418ce9b21680cfc7fbe3`, the same commit as the previous investigation. Integration paths target the latter. Existing raw NFC scans stop offline. The offline code roster has narrower guarantees than the proposed card protocols.

The subsequent [changes through main `aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1`](https://github.com/vladzaharia/passbook/compare/0cea716cf562f949d6f1418ce9b21680cfc7fbe3...aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1) adjust the scanner's result pane and verdict border, a session test clock and a development dependency. The Help, badge, kiosk and admission paths traced here are unchanged. Keep consent and manager decisions outside the admission verdict animation.

This is a design artifact. The specifications, schemas, protocol examples and rollout gates are proposals. Commercial observations are dated. The exact card combination, licenses, RF behavior and acceptance by financial, identity, transport and building operators remain to be qualified.
