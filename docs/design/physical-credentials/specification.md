# Technical specification by page

[Read the full PDF](specification.pdf) · [Read the consolidated Markdown](../../research/physical-credentials.md) · [Design overview](visual-overview.pdf) · [Screen proofs](consent/screens.pdf)

Use the printed page numbers for the PDF. Select a chapter to open its individual Markdown file. Section 03 contains the deferred Java Card, DESFire and combined-card studies.

The [manager handoff](on-device-manager.md) begins on page 106. See [customer choice](customer-consent.md) and [the three staff actions](staff-exceptions.md) for the preceding steps.

## Direction

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 01 | [How one card works across organizations](overview.md) | 2–4 |
| | PDF contents | 5–6 |
| 02 | [What lives on each card](card-layers.md) | 7–10 |
| 03 | [Physical card designs](card-art.md) | 11–15 |
| 04 | [The E3 tap mark](nfc-symbols.md) | 16–19 |
| 05 | [Production within public purchasing limits](public-supply.md) | 20–25 |
| 06 | [Architecture decisions](decisions.md) | 26–29 |
| 07 | [Production architecture](architecture.md) | 30–36 |
| 08 | [What the platform implements today](existing-system.md) | 37–44 |

## Identity and entitlement

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 09 | [Ownership and domain model](domain-model.md) | 45–50 |
| 10 | [Physical ID, bearer issue and fulfillment](physical-identity.md) | 51–55 |
| 11 | [One account, one personal record](person-profile.md) | 56–65 |
| 12 | [Personal details and field requests](profile-catalog.md) | 66–70 |
| 13 | [Sharing on an issued pass](pass-sharing.md) | 71–84 |
| 14 | [Customer consent on a scanner, kiosk and the web](customer-consent.md) | 85–98 |
| 15 | [A previous decline at the desk](staff-exceptions.md) | 99–105 |
| 16 | [A manager at the scanner or kiosk](on-device-manager.md) | 106–119 |
| 17 | [Consent, desk decisions and admission authority](consent-protocol.md) | 120–135 |
| 18 | [What changed since the last visit](operator-history.md) | 136–142 |
| 19 | [Administrator-only ID and passport checks](document-check.md) | 143–150 |
| 20 | [Identity, disclosure and recovery](identity.md) | 151–153 |
| 21 | [Physical credential profiles](credential-profiles.md) | 154–157 |
| 22 | [Signed offline data on Basic tags and TrueTags](offline-tags.md) | 158–165 |
| 23 | [Select a right before executing an action](credential-selection.md) | 166–172 |

## Deferred card research

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 24 | [Decision to defer programmable and DESFire cards](hardware-hold.md) | 173–174 |
| 25 | [Card platforms and qualification evidence](silicon.md) | 175–179 |
| 26 | [Java Card packages and ownership](applet-architecture.md) | 180–183 |
| 27 | [Programmable card specification](java-card.md) | 184–195 |
| 28 | [Card data formats and interoperability vectors](card-data-formats.md) | 196–200 |
| 29 | [Standalone MIFARE DESFire](desfire.md) | 201–206 |
| 30 | [Combined Java Card and DESFire credentials](dual-card.md) | 207–213 |

## Readers and issuance

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 31 | [One scan and a separate customer decision](reader-architecture.md) | 214–228 |
| 32 | [iOS reader integration](ios.md) | 229–235 |
| 33 | [Android reader integration](android.md) | 236–242 |
| 34 | [Desktop, PC/SC and the ACR1555U](desktop.md) | 243–253 |
| 35 | [Dedicated readers and controllers](embedded-readers.md) | 254–262 |
| 36 | [Enrollment, issuance and end of life](enrollment.md) | 263–272 |

## Offline services

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 37 | [Offline authority and reconciliation](offline-architecture.md) | 273–284 |
| 38 | [Admission, tickets and event state](events.md) | 285–288 |
| 39 | [One membership, several admissions](party-admission.md) | 289–298 |
| 40 | [Fast event entry with TrueTags](venue-speed.md) | 299–306 |
| 41 | [Physical access control](access-control.md) | 307–314 |
| 42 | [Transit and fare collection](transit.md) | 315–325 |

## Money

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 43 | [Stored value, allocations and settlement](stored-value.md) | 326–334 |
| 44 | [Paying a participating merchant by reference](payments.md) | 335–343 |
| 45 | [Regulatory and acceptance decisions](compliance.md) | 344–351 |

## Personal applications

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 46 | [Personal signing and service authentication](signing.md) | 352–359 |
| 47 | [PIV over NFC and the Virtual Contact Interface](piv-vci.md) | 360–367 |
| 48 | [Hardware-backed post-quantum signing](post-quantum.md) | 368–373 |
| 49 | [Application catalog and installation decisions](application-catalog.md) | 374–381 |

## Platform integration

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 50 | [Security, consent and privacy controls](security.md) | 382–388 |
| 51 | [Backend and repository integration](backend-integration.md) | 389–398 |
| 52 | [Records, constraints and transaction boundaries](database.md) | 399–417 |
| 53 | [API, bridge and event contracts](api-contracts.md) | 418–431 |

## Qualification

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 54 | [Procurement and product acceptance](procurement.md) | 432–438 |
| 55 | [Cost model](costs.md) | 439–444 |
| 56 | [Performance, endurance and operating capacity](performance.md) | 445–451 |
| 57 | [Conformance and acceptance](testing.md) | 452–463 |

## Delivery

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 58 | [Implementation sequence and release decisions](migration.md) | 464–469 |
| 59 | [Decisions awaiting evidence](open-questions.md) | 470–473 |
| 60 | [Research basis and evidence register](references.md) | 474–476 |
