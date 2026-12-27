# Technical specification by page

[Read the full PDF](specification.pdf) · [Read the consolidated Markdown](../../research/physical-credentials.md) · [Design overview](visual-overview.pdf) · [Screen proofs](consent/screens.pdf)

Use the printed page numbers for the PDF. Select a chapter to open its individual Markdown file. Section 03 contains the deferred Java Card, DESFire and combined-card studies.

The [manager handoff](on-device-manager.md) begins on page 85. See [customer choice](customer-consent.md) and [the three staff actions](staff-exceptions.md) for the preceding steps.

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
| 08 | [What the platform implements today](existing-system.md) | 37–43 |

## Identity and entitlement

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 09 | [Ownership and domain model](domain-model.md) | 44–49 |
| 10 | [Physical ID, bearer issue and fulfillment](physical-identity.md) | 50–54 |
| 11 | [One account, one personal record](person-profile.md) | 55–64 |
| 12 | [Personal details and field requests](profile-catalog.md) | 65–69 |
| 13 | [Customer consent on a scanner, kiosk and the web](customer-consent.md) | 70–77 |
| 14 | [A previous decline at the desk](staff-exceptions.md) | 78–84 |
| 15 | [A manager at the scanner or kiosk](on-device-manager.md) | 85–93 |
| 16 | [Consent, desk decisions and admission authority](consent-protocol.md) | 94–107 |
| 17 | [What changed since the last visit](operator-history.md) | 108–114 |
| 18 | [Administrator-only ID and passport checks](document-check.md) | 115–122 |
| 19 | [Identity, disclosure and recovery](identity.md) | 123–125 |
| 20 | [Physical credential profiles](credential-profiles.md) | 126–130 |
| 21 | [Signed offline data on Basic tags and TrueTags](offline-tags.md) | 131–138 |
| 22 | [Select a right before executing an action](credential-selection.md) | 139–145 |

## Deferred card research

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 23 | [Decision to defer programmable and DESFire cards](hardware-hold.md) | 146–147 |
| 24 | [Card platforms and qualification evidence](silicon.md) | 148–152 |
| 25 | [Java Card packages and ownership](applet-architecture.md) | 153–156 |
| 26 | [Programmable card specification](java-card.md) | 157–168 |
| 27 | [Card data formats and interoperability vectors](card-data-formats.md) | 169–173 |
| 28 | [Standalone MIFARE DESFire](desfire.md) | 174–179 |
| 29 | [Combined Java Card and DESFire credentials](dual-card.md) | 180–186 |

## Readers and issuance

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 30 | [One scan and a separate customer decision](reader-architecture.md) | 187–201 |
| 31 | [iOS reader integration](ios.md) | 202–208 |
| 32 | [Android reader integration](android.md) | 209–215 |
| 33 | [Desktop, PC/SC and the ACR1555U](desktop.md) | 216–226 |
| 34 | [Dedicated readers and controllers](embedded-readers.md) | 227–235 |
| 35 | [Enrollment, issuance and end of life](enrollment.md) | 236–245 |

## Offline services

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 36 | [Offline authority and reconciliation](offline-architecture.md) | 246–257 |
| 37 | [Admission, tickets and event state](events.md) | 258–261 |
| 38 | [One membership, several admissions](party-admission.md) | 262–271 |
| 39 | [Fast event entry with TrueTags](venue-speed.md) | 272–279 |
| 40 | [Physical access control](access-control.md) | 280–287 |
| 41 | [Transit and fare collection](transit.md) | 288–298 |

## Money

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 42 | [Stored value, allocations and settlement](stored-value.md) | 299–307 |
| 43 | [Paying a participating merchant by reference](payments.md) | 308–316 |
| 44 | [Regulatory and acceptance decisions](compliance.md) | 317–324 |

## Personal applications

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 45 | [Personal signing and service authentication](signing.md) | 325–332 |
| 46 | [PIV over NFC and the Virtual Contact Interface](piv-vci.md) | 333–340 |
| 47 | [Hardware-backed post-quantum signing](post-quantum.md) | 341–346 |
| 48 | [Application catalog and installation decisions](application-catalog.md) | 347–354 |

## Platform integration

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 49 | [Security, consent and privacy controls](security.md) | 355–361 |
| 50 | [Backend and repository integration](backend-integration.md) | 362–370 |
| 51 | [Records, constraints and transaction boundaries](database.md) | 371–387 |
| 52 | [API, bridge and event contracts](api-contracts.md) | 388–400 |

## Qualification

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 53 | [Procurement and product acceptance](procurement.md) | 401–407 |
| 54 | [Cost model](costs.md) | 408–413 |
| 55 | [Performance, endurance and operating capacity](performance.md) | 414–420 |
| 56 | [Conformance and acceptance](testing.md) | 421–430 |

## Delivery

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 57 | [Implementation and migration decisions](migration.md) | 431–436 |
| 58 | [Decisions awaiting evidence](open-questions.md) | 437–440 |
| 59 | [Research basis and evidence register](references.md) | 441–443 |
