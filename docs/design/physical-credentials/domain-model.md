# Ownership and domain model

**Proposed extension.** Keep account, holder, pass, organization and staff records. Add a protected person and carrier registry, tenant-scoped credential bindings and explicit rights for the cases a pass alone cannot express. This is a logical model. [Database](database.md) defines storage boundaries.

```mermaid
erDiagram
  PERSON ||--o{ ACCOUNT_LINK : controls
  ACCOUNT ||--o{ ACCOUNT_LINK : authenticates
  PERSON |o--o{ ASSIGNMENT : receives
  CARRIER ||--o{ ASSIGNMENT : has_history
  CARRIER ||--|{ ENVIRONMENT : contains
  ENVIRONMENT |o--o{ CREDENTIAL : protects
  PERSON ||--o{ SUBJECT_LINK : consents
  ORGANIZATION ||--o{ SUBJECT : recognizes
  SUBJECT ||--o| SUBJECT_LINK : maps_privately
  SUBJECT ||--o{ MEMBERSHIP : holds
  ISSUER ||--o{ CREDENTIAL : issues
  CREDENTIAL ||--o{ BINDING : presents
  SUBJECT |o--o{ BINDING : person_scope
  PASS |o--o{ BINDING : pass_scope
  MEMBERSHIP |o--o{ BINDING : membership_scope
  ORGANIZATION ||--o{ PASS : owns
  ACCOUNT |o--o{ PASS : holder
  PASS |o--o{ RIGHT : confers
  SUBJECT |o--o{ RIGHT : beneficiary
  RIGHT ||--o{ ALLOCATION : delegates
  READER ||--o{ TRANSACTION : initiates
  TRANSACTION ||--o{ RECEIPT : evidences
```

The diagram shows current relationships. A temporary loan can have custody without a linked person. A physical credential has one active environment. Digital credentials use their own provider or device origin. Each right has a source and at least a pass or a subject. Where both are present, verify the beneficiary relationship and its version.

A binding targets exactly one of a pass, an issuer subject, or an explicitly named membership. Each credential belongs to one issuer, organization, mode and audience. One scoped credential can be bound to a subject for discovery and narrowed by an explicit allowed-pass set. Do not interpret the three optional binding-target edges as permission to union distinct owners.

## Terms and records

| Term | Meaning and rule | Existing or proposed home |
| --- | --- | --- |
| Person | Private recovery principal. Can be accountless, pseudonymous or proofed. Multiple accounts can be linked with evidence. | New `people` and `person_accounts` behind a restricted service |
| User account | Login and recovery mechanism with verified sign-in identities. May also be staff. | `users`, `auth_identities`, `user_emails`, `sessions` |
| Holder | Who owns or awaits one pass. A parent may hold a dependent's ticket. | Existing `passes.owner_user_id` and `holder_email` projection |
| Organization | Tenant controlling products, roles and data. Test and live remain separate. | `orgs`, `org_memberships` |
| Issuer | Organization or delegated trust service able to sign facts for a named namespace. May be distinct from the venue and merchant. | New `credential_issuers` and explicit trust policies |
| Identity | Verified or asserted attributes plus evidence provenance. An Apple signing identity remains a pass-issuer object. | New `identity_claims`, separate from `signing_identities` |
| Subject | Opaque party known to one organization. Can represent an unlinked visitor. | New `credential_subjects`, private `subject_links` |
| Carrier | Physical stock item with independent custody episodes. Digital devices have a separate registration lifecycle. | New `carriers` and `carrier_assignments`. Legacy tags keep `nfc_tags`. |
| Environment | Individually provisionable execution or key domain, for example native DESFire inside a combined card. | New `carrier_environments`. No visible common serial required. |
| Credential | Versioned proof key or scoped reference for an audience. Can expire or be lost without terminating the entitlement. | New `credentials` and issuer key references. Preserve existing wallet projections. |
| Credential binding | Authority to present a specific subject, membership or pass through a credential. Time-bounded, versioned and auditable. | `tag_bindings` for legacy, `credential_bindings` for richer scopes |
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
- An unclaimed visitor credential has a bounded pass or visit binding and a return deadline. It cannot silently become a permanent organization subject or expose all passes upon account creation. Linking requires verified control and explicit expansion.
- Household and guest admission select individual rights. A staff door requests a staff access right, a public door requests membership, a staff login requests authentication. Passing one policy does not satisfy either of the others.

## Typical footprint for the running case

The rink issues one membership access right, one rental counter with ten units, two different game pass IDs and a separate staff audience. It associates a financial wallet with the customer's program subject. The gym issues a recurring membership with location permissions, a locker lease and a distinct guest right. Transit signs a zone/product pass and a concession claim and holds a transport account. The convention issues one badge, several zone rights and one right per extra experience. A central personal claim, payment agreement, signing certificate and optional authenticator are all independently consented.

A general reader never enumerates this inventory. The convention receives a badge proof and whichever restricted-area facts it is authorized to see. The rink retains no mapping to the gym's identifier. [Selection](credential-selection.md) follows this person through each interaction.
