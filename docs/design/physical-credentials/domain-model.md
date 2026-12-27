# Ownership and domain model

**Proposed extension.** Keep account, holder, pass, organization and staff records. Add a protected person and carrier registry, tenant-scoped credential bindings and explicit rights for the cases a pass alone cannot express. This is a logical model. [Database](database.md) defines storage boundaries.

### People and issuer subjects

```mermaid
erDiagram
  ACCOUNT ||--|| PERSON : owns
  PERSON ||--o{ PROFILE_FIELD : maintains
  PERSON ||--o{ SUBJECT_LINK : consents
  ORGANIZATION ||--o{ SUBJECT : recognizes
  SUBJECT ||--o| SUBJECT_LINK : maps_privately
  SUBJECT ||--o{ MEMBERSHIP : holds
```

No issuer can use its own subject reference to enumerate a person's other memberships. A field is disclosed only under its own scope. An anonymous visit requires no subject link.

### Assignment and physical issue

```mermaid
erDiagram
  PERSON |o--o{ ASSIGNMENT : receives
  CARRIER ||--o{ ASSIGNMENT : has_history
  BEARER_ISSUE |o--o| ASSIGNMENT : limits
  ASSIGNMENT ||--o{ IMPRESSION : records
  PASS ||--o{ BEARER_ISSUE : restricts
  CARRIER ||--|{ ENVIRONMENT : contains
  ENVIRONMENT |o--o{ CREDENTIAL : protects
```

The same carrier can have several successive custodians. Close the prior assignment before the next one begins. Printed information is a dated impression.

### Credential and binding

```mermaid
erDiagram
  ISSUER ||--o{ CREDENTIAL : issues
  CREDENTIAL ||--o{ BINDING : presents
  SUBJECT |o--o{ BINDING : person_scope
  PASS |o--o{ BINDING : pass_scope
  MEMBERSHIP |o--o{ BINDING : membership_scope
```

### Rights and transaction evidence

```mermaid
erDiagram
  ORGANIZATION ||--o{ PASS : owns
  ACCOUNT |o--o{ PASS : holder
  PASS |o--o{ RIGHT : confers
  SUBJECT |o--o{ RIGHT : beneficiary
  RIGHT ||--o{ ALLOCATION : delegates
  READER ||--o{ TRANSACTION : initiates
  TRANSACTION ||--o{ RECEIPT : evidences
```

The diagrams show proposed relationships, including the one-to-one link for every personal account. A time-bounded loan or a temporary bearer issue can have custody without a linked person. Each assignment has exactly one of a personal account link through the person, a loan or a bearer issue. A physical credential has one active environment. Digital credentials use their own provider or device origin. Each right has a source and at least a pass or a subject. Where both are present, verify the beneficiary relationship and its version.

A binding targets exactly one of a pass, an issuer subject, or an explicitly named membership. Each credential belongs to one issuer, organization, mode and audience. One scoped credential can be bound to a subject for discovery and narrowed by an explicit allowed-pass set. Do not interpret the three optional binding-target edges as permission to union distinct owners.

## Terms and records

| Term | Meaning and rule | Existing or proposed home |
| --- | --- | --- |
| Person | Canonical, optionally proofed personal record. One per personal account. | Private `people` with a unique `user_id` and [versioned fields](person-profile.md) |
| User account | One owner for profile, consent and recovery with multiple linked sign-in identities. May also be staff. | `users`, `auth_identities`, `user_emails`, `sessions` |
| Holder | Who owns or awaits one pass. A parent may hold a dependent's ticket without becoming its beneficiary. | Existing `passes.owner_user_id` and `holder_email` projection |
| Organization | Tenant controlling products, roles and data. Test and live remain separate. | `orgs`, `org_memberships` |
| Issuer | Organization or delegated trust service able to sign facts for a named namespace. May be distinct from the venue and merchant. | New `credential_issuers` and explicit trust policies |
| Identity | Verified or asserted attributes plus evidence provenance. An Apple signing identity remains a pass-issuer object. | New `identity_claims`, separate from `signing_identities` |
| Subject | Opaque party known to one organization. Can represent an unlinked visitor. | New `credential_subjects`, private `subject_links` |
| Carrier | Physical stock item with independent custody episodes. Digital devices have a separate registration lifecycle. | New `carriers` and `carrier_assignments`. Tag records use `nfc_tags`. |
| Bearer issue | One short-lived pass in an issuer and mode, with no account or alias for a person. Sale evidence remains restricted. | Proposed `bearer_issues` with existing `unassigned` holder state. |
| Physical ID | A particular print of approved fields fixed at fulfillment. A registered card may have none. | Proposed `card_impressions` in the private issuance domain. |
| Environment | Individually provisionable execution or key domain, for example native DESFire inside a combined card. | New `carrier_environments`. No visible common serial required. |
| Credential | Versioned proof key or scoped reference for an audience. Can expire or be lost without terminating the entitlement. | New `issued_credentials` and issuer key references. Preserve existing wallet projections. |
| Pass sharing | Permission for a specified output, recipient and purpose on one issued pass and its current beneficiary. The presentation channel can narrow it. | [Private relationship, pass policy and grant](pass-sharing.md) |
| Credential binding | Authority to present a specific subject, membership or pass through a credential. Time-bounded, versioned and auditable. | `tag_bindings` for direct tag assignments, `credential_bindings` for richer scopes |
| Membership | One customer relationship such as a family plan, staff benefit or season subscription. An organization can issue several. | Pass where sufficient, otherwise `program_memberships`. `org_memberships` stays console authorization. |
| Pass | Existing, independently transferable lifecycle and displayed artifact. | `passes`, templates, releases and delivery channels |
| Entitlement | A particular right to receive a service. Distinct from the platform plan entitlements controlling product availability. | Existing scan action plus optional `service_rights` indexed by issuer, event, action and unit |
| Ticket | One admission unit with its own cancellation, seat and redemption state. | One pass per independently transferable ticket, linked to an event and seat when needed |
| Access grant | Policy allowing a subject into a place within a schedule. A database authority grant is a separate transactional check. | Existing access manifest and zones plus delegated grants |
| Wallet | Financial program relationship with a holder. Apple/Google/Samsung wallet artifacts remain delivery mechanisms. | New `value_wallets` and ledger accounts |
| Balance | Posted liability or available amount for one unit, currency, fund class and issuer. | Derived from balanced postings, reservations and allocations |
| Payment agreement | Versioned authority for a named merchant to use a particular provider method under explicit terms. | New `payment_agreements`, scoped provider references |
| Reader | Hardware endpoint that performs a radio or contact exchange. Can move between authorized scanner installations. | New `credential_readers` with installation key, transport and attested capabilities |
| Scanner | Existing authenticated device or till principal with a session, setup and role. | `scanners`, `scanning_devices`, `scanning_sessions`, `scan_staff` |
| Transaction | One durable intent, its semantic request hash, authority generation and result. A group may have child transactions. | New `credential_transactions` referencing `scans`, ledger or service facts |
| Receipt | Evidence of a committed effect or recorded decision. A reader acknowledgment only proves delivery. | New `credential_receipts` plus service-specific immutable evidence |

## Relationships that must survive change

- The issuer, service operator, scanner operator, merchant of record and funds custodian can all be different. An explicit delegation names both parties, allowed purposes, territory or venue, keys, data fields, expiry and loss owner. There is no transitive default.
- The primary account holder can manage a dependent, hold two tickets for different seats, own multiple cards and also work at the rink. A guardian delegation specifies affected passes and allowed operations. Never infer family, staff or billing authority from shared email or custody of a card.
- A digital and physical credential can point to the same unlimited benefit. When both can consume a unit, they must call its one writer. If offline state moves to one of them, the other sees the restriction. A replaced device receives new keys and an incremented binding generation.
- A [bearer ticket](physical-identity.md) grants only the named unit to its presenter until use, expiry or revocation. The buyer may be a different party. The sale and the assignment confer no automatic rights to one another. Re-registration fences the old channels and transfers only remaining authorized rights. Printed names and colors never establish custody.
- An unclaimed visitor credential on loan has a bounded pass or visit binding and a return deadline. It cannot silently become a permanent organization subject or expose all passes upon account creation. Linking requires verified control and explicit expansion.
- [Household and guest admission](party-admission.md) can combine independent passes and an allowance built into a membership. Count people separately from passes. A staff door requests a staff access right, a public door requests membership, a staff login requests authentication. Passing one policy does not satisfy either of the others.

## Typical footprint for the running case

The rink issues one membership access right, one rental counter with ten units, two different game pass IDs and a separate staff audience. It associates a financial wallet with the customer's program subject. The gym issues a recurring membership with location permissions, a locker lease and a distinct guest right. Transit signs a zone/product pass and a concession claim and holds a transport account. The convention issues one badge, several zone rights and one right per extra experience. A central personal claim, payment agreement, signing certificate and optional authenticator are all independently consented.

A general reader never enumerates this inventory. The convention receives a badge proof and whichever restricted-area facts it is authorized to see. The rink retains no mapping to the gym's identifier. [Selection](credential-selection.md) follows this person through each interaction.
