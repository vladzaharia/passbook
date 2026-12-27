# Technical specification by page

[Read the full PDF](specification.pdf) · [Read the consolidated Markdown](../../research/physical-credentials.md) · [Design overview](visual-overview.pdf) · [Screen proofs](consent/screens.pdf)

Use the printed page numbers for the PDF. Select a chapter to open its individual Markdown file. Section 03 contains the deferred Java Card, DESFire and combined-card studies.

The [manager handoff](on-device-manager.md) begins on page 88. See [customer choice](customer-consent.md) and [the three staff actions](staff-exceptions.md) for the preceding steps.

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
| 13 | [Customer consent on a scanner, kiosk and the web](customer-consent.md) | 70–80 |
| 14 | [A previous decline at the desk](staff-exceptions.md) | 81–87 |
| 15 | [A manager at the scanner or kiosk](on-device-manager.md) | 88–98 |
| 16 | [Consent, desk decisions and admission authority](consent-protocol.md) | 99–112 |
| 17 | [What changed since the last visit](operator-history.md) | 113–119 |
| 18 | [Administrator-only ID and passport checks](document-check.md) | 120–127 |
| 19 | [Identity, disclosure and recovery](identity.md) | 128–130 |
| 20 | [Physical credential profiles](credential-profiles.md) | 131–135 |
| 21 | [Signed offline data on Basic tags and TrueTags](offline-tags.md) | 136–143 |
| 22 | [Select a right before executing an action](credential-selection.md) | 144–150 |

## Deferred card research

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 23 | [Decision to defer programmable and DESFire cards](hardware-hold.md) | 151–152 |
| 24 | [Card platforms and qualification evidence](silicon.md) | 153–157 |
| 25 | [Java Card packages and ownership](applet-architecture.md) | 158–161 |
| 26 | [Programmable card specification](java-card.md) | 162–173 |
| 27 | [Card data formats and interoperability vectors](card-data-formats.md) | 174–178 |
| 28 | [Standalone MIFARE DESFire](desfire.md) | 179–184 |
| 29 | [Combined Java Card and DESFire credentials](dual-card.md) | 185–191 |

## Readers and issuance

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 30 | [One scan and a separate customer decision](reader-architecture.md) | 192–206 |
| 31 | [iOS reader integration](ios.md) | 207–213 |
| 32 | [Android reader integration](android.md) | 214–220 |
| 33 | [Desktop, PC/SC and the ACR1555U](desktop.md) | 221–231 |
| 34 | [Dedicated readers and controllers](embedded-readers.md) | 232–240 |
| 35 | [Enrollment, issuance and end of life](enrollment.md) | 241–250 |

## Offline services

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 36 | [Offline authority and reconciliation](offline-architecture.md) | 251–262 |
| 37 | [Admission, tickets and event state](events.md) | 263–266 |
| 38 | [One membership, several admissions](party-admission.md) | 267–276 |
| 39 | [Fast event entry with TrueTags](venue-speed.md) | 277–284 |
| 40 | [Physical access control](access-control.md) | 285–292 |
| 41 | [Transit and fare collection](transit.md) | 293–303 |

## Money

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 42 | [Stored value, allocations and settlement](stored-value.md) | 304–312 |
| 43 | [Paying a participating merchant by reference](payments.md) | 313–321 |
| 44 | [Regulatory and acceptance decisions](compliance.md) | 322–329 |

## Personal applications

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 45 | [Personal signing and service authentication](signing.md) | 330–337 |
| 46 | [PIV over NFC and the Virtual Contact Interface](piv-vci.md) | 338–345 |
| 47 | [Hardware-backed post-quantum signing](post-quantum.md) | 346–351 |
| 48 | [Application catalog and installation decisions](application-catalog.md) | 352–359 |

## Platform integration

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 49 | [Security, consent and privacy controls](security.md) | 360–366 |
| 50 | [Backend and repository integration](backend-integration.md) | 367–376 |
| 51 | [Records, constraints and transaction boundaries](database.md) | 377–393 |
| 52 | [API, bridge and event contracts](api-contracts.md) | 394–407 |

## Qualification

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 53 | [Procurement and product acceptance](procurement.md) | 408–414 |
| 54 | [Cost model](costs.md) | 415–420 |
| 55 | [Performance, endurance and operating capacity](performance.md) | 421–427 |
| 56 | [Conformance and acceptance](testing.md) | 428–438 |

## Delivery

| Chapter | Title | Pages |
| ---: | --- | ---: |
| 57 | [Implementation and migration decisions](migration.md) | 439–444 |
| 58 | [Decisions awaiting evidence](open-questions.md) | 445–448 |
| 59 | [Research basis and evidence register](references.md) | 449–451 |
