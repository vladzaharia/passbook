# PassBook physical credentials

**Production design · 26 December 2026 · proposed**

One card can represent many independently issued credentials. The scanner already knows what the person is trying to do. It requests proof for that purpose, selects the right entitlement and commits any change at one authorized writer. A public skating tap cannot select the staff door, spend a ticket unnecessarily or charge a linked payment method.


## Recommendation

- Keep Basic and TrueTags. Use a programmable dual-interface Java Card for high-assurance multi-issuer credentials. Issue standalone DESFire EV3 for managed estates. Buy a combined card when an operator needs native DESFire.
- Keep one scanner experience. Discover only permitted applications. Use a guided second tap for a required RF reset, consequential choice or recovery. Never turn failed secure evidence into UID approval.
- Preserve PassBook's pass, holder, event and scan authorities. Use a venue writer for multi-gate outages. An isolated device needs exclusive rights, secure card state or a stated loss policy.
- Separate monetary accounts from pass values and platform billing. Reserve funds before offline use. A linked method needs a merchant agreement and payment approval. A tap alone gives no bank authorization.
- Keep personal signing and authentication opt-in. No surveyed card proves simultaneous custom applet rights, EV3, PIV, VCI, fresh NFC document signing, FIDO2 and post-quantum signing.

Budget **USD 533** incrementally for the recommended two-bench evaluation using existing phones, computers and the ACR1555U. A production quote requires the exact licensed build and acceptance evidence.

## Reading order

| Section | Chapters |
| --- | --- |
| 01 · Direction | [30 decisions](#01-architecture-decisions) · [Production architecture](#02-production-architecture) · [Existing system and ten traces](#03-what-the-platform-implements-today) |
| 02 · Identity and entitlement | [Domain model](#04-ownership-and-domain-model) · [Identity and disclosure](#05-identity-disclosure-and-recovery) · [Profiles and TrueTags](#06-physical-credential-profiles) · [Selection and four-organization example](#07-select-a-right-before-executing-an-action) |
| 03 · Cards | [Platform evidence](#08-card-platforms-and-procurement-baseline) · [Applet boundaries](#09-java-card-packages-and-ownership) · [Java Card](#10-programmable-card-specification) · [Data formats and vectors](#11-card-data-formats-and-interoperability-vectors) · [DESFire](#12-standalone-mifare-desfire) · [Dual cards](#13-combined-java-card-and-desfire-credentials) |
| 04 · Readers and issuance | [Automatic discovery](#14-one-scan-across-five-credential-profiles) · [iOS](#15-ios-reader-integration) · [Android](#16-android-reader-integration) · [Desktop and ACR1555U](#17-desktop-pcsc-and-the-acr1555u) · [Embedded readers](#18-dedicated-readers-and-controllers) · [Enrollment and lifecycle](#19-enrollment-issuance-and-end-of-life) |
| 05 · Offline services | [Authority and capability matrix](#20-offline-authority-and-reconciliation) · [Events](#21-admission-tickets-and-event-state) · [Access control](#22-physical-access-control) · [Transit](#23-transit-and-fare-collection) |
| 06 · Money | [Prepaid accounts and purse](#24-stored-value-allocations-and-settlement) · [Linked payments and issuing](#25-paying-a-participating-merchant-by-reference) · [Regulatory decisions](#26-regulatory-and-acceptance-decisions) |
| 07 · Personal applications | [Digital signatures](#27-personal-signing-and-service-authentication) · [PIV and VCI](#28-piv-over-nfc-and-the-virtual-contact-interface) · [Post-quantum signing](#29-hardware-backed-post-quantum-signing) · [Application catalog](#30-application-catalog-and-installation-decisions) |
| 08 · Platform integration | [Security and privacy](#31-security-consent-and-privacy-controls) · [Repository integration](#32-backend-and-repository-integration) · [Data model and constraints](#33-records-constraints-and-transaction-boundaries) · [APIs and bridges](#34-api-bridge-and-event-contracts) |
| 09 · Qualification | [Equipment and supplier questionnaire](#35-procurement-and-product-acceptance) · [Costs](#36-cost-model) · [Performance and capacity](#37-performance-endurance-and-operating-capacity) · [Acceptance tests](#38-conformance-and-acceptance) |
| 10 · Delivery | [Migration roadmap](#39-implementation-and-migration-decisions) · [Open questions](#40-decisions-awaiting-evidence) · [Evidence and references](#41-research-basis-and-evidence-register) |

## Scope of evidence

The supplied checkout is `06cb6d6fc14f62cf023a2664afa160b1c45c0d92`. The fetched main branch is `0cea716cf562f949d6f1418ce9b21680cfc7fbe3`, the same commit as the previous investigation. Both were inspected. Integration paths target the latter. Existing raw NFC scans stop offline. The offline code roster has narrower guarantees than the proposed card protocols.

This is a design artifact. The specifications, schemas, protocol examples and rollout gates are proposals. Commercial observations are dated. The exact card combination, licenses, RF behavior and acceptance by financial, identity, transport and building operators remain to be qualified.

---

## 01. Architecture decisions

These decisions fix the production direction. Purchasing and activation depend on the stated evidence. Each decision links to its specification, including the basis for the recommendation.

### Carrier and application choices

| Question | Decision and rationale | Tradeoff and condition to revisit |
| --- | --- | --- |
| 1. Ideal Java Card | Tender a dual-interface ID-1 SmartMX3 P71D600, JCOP ID 2 SEMS / JCOP 4.5, 450 kB class, Classic 3.0.5, GP 2.3.1 with SCP03 S16, issuer control and ≥256 KiB net Java space. [Full requirements](#08-card-platforms-and-procurement-baseline). | This is a requested configuration. A retail J3R452 name guarantees too little. Qualify an alternate OS or use separate media if the build, rights, cryptography or memory cannot be obtained. |
| 2. Installed software | Install one [presentation package](#09-java-card-packages-and-ownership) and its managed security domain. Add a separately governed purse only for an approved spend program. No default public certificate directory. | More lifecycle controls than one large applet. Require separate security domains or stock for partners with independent code ownership. |
| 3. Card data | Keep bounded audience-specific keys, issuer grants, opaque handles, generations and exclusive rights with a recovery journal. [Java memory map](#10-programmable-card-specification). | Card capacity limits disconnected coverage. Add a grant only when a latency, privacy or outage requirement justifies the state and renewal cost. |
| 4. Standalone DESFire | EV3 16 kB, AES, protected files, transaction evidence and distinct applications for participating issuers. [8 kB](#12-standalone-mifare-desfire) for smaller measured profiles. | SAM-backed fixed readers are attractive. Finite storage and fixed commands limit service logic. Use Java or an online writer for richer policy. |
| 5. Ideal combined card | Same Java build with licensed native EV3, 16 KiB preferred, 8 KiB minimum for a smaller profile, Classic disabled. [Dual routing contract](#13-combined-java-card-and-desfire-credentials). | Buy it only where native compatibility is necessary. Require simultaneous memory and routing evidence. Otherwise issue Java with a separate operator credential when needed. |
| 6. Shared state | Share the physical carrier, lifecycle inventory and issuer-attested component linkage. Treat keys, transactions, space and RF contexts as independent. | A supplier-specific bridge could simplify provisioning after documentation and isolation testing. Never require an atomic cross-environment debit. |
| 7. Develop | Develop the credential presentation and bounded entitlement operations. Specify the isolated purse and commission an independently reviewed implementation if venue allocation cannot meet the need. | A separate applet per membership spends memory and multiplies updates. Reconsider only for a distinct security owner or mandatory ecosystem protocol. |
| 8. License | License the card OS, protected management support, native EV3 and, where accepted, PIV, FIDO and operator applications. [Application catalog](#30-application-catalog-and-installation-decisions). | Adds licensing, configuration and assurance work. A generic applet cannot confer ecosystem certification. Retain companions if coexistence is uncertain. |
| 9. Keep off card | Preserve the [platform model](#04-ownership-and-domain-model) for people, recovery, pass definitions, ownership, products, fare rules, payment references, settlement, revocation and audit. | Replicated facts age. Delegate minimum state to qualified writers only for a defined outage or latency need. |

### What the user and operator do

| Question | Decision and rationale | Tradeoff and condition to revisit |
| --- | --- | --- |
| 10. Many passes and issuers | Reuse pass and user scope, add pairwise audience bindings and a complete, revisioned [selection](#07-select-a-right-before-executing-an-action). Honor included coverage before charged units. Each seat is independent. | Ambiguous consequences need an explicit choice. Stop on incomplete search. Add indexed shortcuts only if equivalent to full selection. |
| 11. One scan | One [purpose-driven experience](#14-one-scan-across-five-credential-profiles) across five profiles. Preselect allowed routes and minimum assurance. Ordinary healthy paths can finish in one hold. | A chooser, fresh consent, OS-selected route, RF reset or uncertain commit may need another hold. A failed secure proof ends that attempt. |
| 12. iPhone | Use [Core NFC](#15-ios-reader-integration) in the foreground, with declared AIDs, purpose-specific polling and explicit handling of initial selection. | Test by OS and tag type. Use an approved accessory where routing, timing, continuous reading or protected symmetric operations require it. |
| 13. Android | Dispatch the [Java reader-mode callback](#16-android-reader-integration) before existing VAS or NDEF probes. Prefer IsoDep and built-in RF, opt into USB or a certified accessory. | Device transceive limits and lifecycle vary. Admit a device to the fleet only for the combinations it passes. |
| 14. Desktop | Add an authenticated local [PC/SC service](#17-desktop-pcsc-and-the-acr1555u) with typed requests tied to an approved origin and commissioned installation. | Requires native distribution. Retain a managed desktop client where browser policy cannot safely bind origin and operator. |
| 15. Owned ACR1555U | Use for USB RF development, programming trials and PC/SC. Android already has a USB path. Qualify BLE and any SAM route separately. [Reader capability evidence](#17-desktop-pcsc-and-the-acr1555u). | It cannot accept an ID-1 contact card. Add a contact reader. Require dedicated [embedded hardware](#18-dedicated-readers-and-controllers) for an unattended lock or validator. |
| 16. Self-enrollment | Yes for eligible, preconfigured media with holder authentication, a supported phone and authorized [personalization](#19-enrollment-issuance-and-end-of-life). | Factory installation, sensitive key injection and uncertain recovery belong at commissioned stations until the exact mobile protocol qualifies. |
| 17. Offline | Use [scoped grants](#20-offline-authority-and-reconciliation) for repeatable facts, a venue authority for coordinated effects, exclusive units for isolated readers or cards, and explicit risk limits otherwise. | A partition can force refusal. Expand capabilities by partitioning real rights or funding exposure, never by trusting more cached copies. |

### Payments, trust and delivery

| Question | Decision and rationale | Tradeoff and condition to revisit |
| --- | --- | --- |
| 18. Stored value | A [balanced monetary ledger](#24-stored-value-allocations-and-settlement) per program and currency. Remove an allocation from online availability before delegating it to a venue or isolated purse. | Lost authority can strand money. Require verified closure or a separately funded loss policy. Existing pass values remain operational units. |
| 19. Linked method | Merchant-scoped hosted registration, explicit purchase and direct provider charge under the seller's [agreement](#25-paying-a-participating-merchant-by-reference). A card holds no bank number. | A proprietary credential confers no ordinary terminal acceptance. Require written processor approval for express or deferred variants. Evaluate open loop as an independent issuing program. |
| 20. Offline linked payment | Prefer reserved prepaid funds. If approved, the merchant can accept a capped obligation for later collection with separate consent. | The merchant may lose the sale amount. Decline where limits, proof, policy or customer agreement are insufficient. No offline bank guarantee. |
| 21. Document signing | Yes, through a licensed [signing credential](#27-personal-signing-and-service-authentication) and a trusted preview and consent client. Start with a separate contact-capable PIV-compatible signer. | Certificate trust and PIN policy depend on issuer and verifier. Combine only if privacy, compatibility and independent lifecycle survive. |
| 22. VCI | Evaluate IDEMIA ID-One PIV 243 on Cosmo X under the [exact VCI order criteria](#28-piv-over-nfc-and-the-virtual-contact-interface), including secure messaging, pairing policy, slot 9C permissions, CA and middleware. | A successful contactless login does not establish a fresh document signature. Require witnessed 9C signatures after field removal on every supported client. Otherwise retain contact. |
| 23. Post-quantum | Evaluate on-card ML-DSA-65 separately, with classical compatibility and independent verification. [Hardware evidence](#29-hardware-backed-post-quantum-signing). | NFC latency, platform access and relying software remain gates. No single surveyed order code proves all requested capabilities together. Migrate by key and profile version. |
| 24. Other applications | Prioritize [passkey login, private claims, lending, campus services, guest and locker rights](#30-application-catalog-and-installation-decisions). Use existing rights and issuer cooperation. | Reject unbounded applet growth. Add a dedicated application only for interoperable authentication, a distinct security owner or an enforceable offline state machine. |
| 25. Development hardware | Reuse current equipment, add sample media, ACR39U-UF contact readers, SAM AV3 kits and an ACR1552U for a second bench. [Bill of materials](#36-cost-model). | One bench saves cost but cannot reproduce simultaneous independent failures. Retail samples establish feasibility only. |
| 26. Production procurement | Contract the personalized build, issuer key custody, provisioning service and signed lot records. Qualify [readers by role](#35-procurement-and-product-acceptance) including dedicated controllers and validators. | Require alternate supply, change notification, recovery rights and measured samples. No blanket order on a controller name. |
| 27. Card price | Example 10-unit rates are USD 0.30 Basic, 0.80 blank 424 and 2.40 EV3 8K. Java development samples USD 25 and EV3C USD 35 each. [Dated volume evidence](#36-cost-model). | Prices vary by SKU and quantity. No verified complete production price for the proposed Java or combined profiles. Replace indications with exact written offers. |
| 28. Startup cost | USD 310 for one bench, **USD 533 for two** with existing host hardware. USD 1,474.58 for two with the optional reference identity set. | These are incremental equipment subtotals. Full production funding depends on fixed costs, licensing, stock, labor, recurring cost, certification and reserves. Unknowns remain open in the cost model. |
| 29. Repository | Extend [Hono and D1 authority grants](#32-backend-and-repository-integration), existing pass and scan modules, native bridges and generated APIs. New domains own inventory, authority transfer and financial effects. | Preserve old clients. Add a local writer only for local commitments, and a regulated posting service for actual money. [Migration order](#39-implementation-and-migration-decisions) protects active grants. |
| 30. Unresolved decisions | Require [specific evidence](#40-decisions-awaiting-evidence) for combined silicon, privacy, routing, legal authority, operations and costs before enabling each service. | If a supplier or partner cannot meet a requirement, narrow that deployment or use a separate qualified medium. Preserve the same authorization and accounting boundaries. |

---

## 02. Production architecture

**Decision.** Issue one carrier that can host several independent credentials. Resolve a presentation against a specific transaction purpose, then spend a right at exactly one authority. Ordinary admission should work with a cheap tag or a digital pass. Require stronger evidence when the cost of an unauthorized action warrants it. Make the programmable card the default for high-assurance multi-issuer use. Buy a combined card only for programs with a real native DESFire requirement.

### Boundaries

```mermaid
flowchart TB
  subgraph Issuance
    P[Person and recovery] --> I[Carrier inventory]
    O[Organization issuer] --> C[Scoped credential and bindings]
    I --> C
    K[Issuer HSM] --> C
    C --> S[Personalization job]
  end
  S --> H[Physical carrier]
  subgraph Venue
    H --> R[Reader and signed intent]
    R --> A[Verifier and entitlement selection]
    A --> L[Local controller or venue authority]
    A --> W[Card with exclusive allocation]
    L --> D[Door relay or turnstile]
  end
  subgraph Cloud
    R --> API[Worker and scan guard]
    API --> G[Existing pass, scan and grant logic]
    G --> DB[(D1)]
    G --> F[Financial posting authority]
    F --> PSP[Merchant processor]
    DB --> Q[Outbox, jobs and webhooks]
  end
  L -->|signed journal| API
  W -->|receipt via reader| API
```

The paths from the verifier to the cloud, venue or card are alternatives for a given write. No operation waits on two independent authorities to commit atomically. The physical actuator is downstream of the decision. The diagram omits the separate, user-initiated certificate client and processor-hosted checkout by design.

| Responsibility | Source of truth | What can be copied |
| --- | --- | --- |
| Person, account recovery, possession history | Restricted PassBook recovery service | An audience-specific opaque subject, only with permission |
| Membership, ticket terms, event, access policy | Existing tenant pass and scan modules, or a contracted partner | Signed, scoped facts or a time-bound delegated decision policy |
| Current holder of a mutable right | Authority assignment and generation in the owning service | A read-only projection elsewhere. Only disjoint slices may be delegated. |
| Admission, occupancy, route or spend decision | Designated writer during its generation | Authenticated receipt, reason and later projection |
| Cash liabilities and merchant payables | Balanced ledger of the legally responsible program | Reconciled balance and separately labelled unsettled activity |
| Bank authorization and payout | Provider records per merchant account | Idempotent intent, verified events and reconciliation references |
| Card proof | Non-exportable key or issuer-verifiable MAC in its own domain | Public trust material and one transaction's evidence |

### Sequence for a normal tap

```mermaid
sequenceDiagram
  participant T as Staff terminal
  participant V as Chosen authority
  participant R as Trusted reader
  participant C as Card
  T->>V: Request admission at A, public skating
  V-->>R: Bound intent, challenge, expiry and acceptable profiles
  R->>C: Select authorized application and prove reader scope
  C-->>R: Pairwise evidence for A
  R->>V: Evidence and transaction ID
  V->>V: Authenticate, select, recheck grant and commit
  V-->>T: Approved with receipt
  T->>T: Admit once and record actual passage if sensed
```

A session can preload a policy and a pool of one-use intents. An authorized offline verifier creates a fresh challenge from an approved local source, within its ceiling. A public tag has no reader-authentication step and can satisfy only the corresponding low-assurance policy. On a card-owned mutation the reader journals the intent, authenticates, selects, then obtains a committed card receipt before approval. A selection requiring a human pause can finish on a later tap. Do not keep a radio link open through a bank challenge.

### Invariants that survive changes of technology

1. **Scope before discovery.** A paired scanner or approved controller chooses tenant, mode, audience, event or place, action, assurance floor and allowed applications. An account appearing in four organizations creates no right to query the others.
2. **Evidence before selection.** Bind the evidence to the expected profile and, when supported, the transaction. A failed secure operation is never retried as a UID. A named action is never substituted by the card or by ranking.
3. **Selection before consent.** Identify the exact right and disclose consequences. Free entry cannot debit value. Reading the same card twice cannot implicitly select a second ticket, change a funding source or approve a document.
4. **One writer per unit.** Ordinary replicated grants can prove nonexclusive facts such as monthly eligibility. A ride, seat, entry token, capacity slot or cent that must be conserved requires exclusive state. Transactions may consume multiple units only inside a single writer or through explicitly reserved and compensated steps.
5. **No success by silence.** After a potentially committed write, the outcome is pending until the authorized result can be recovered. A new tap, radio reset, timeout, lost message or API retry cannot generate an independent debit.
6. **Independent revocation.** Revoking organization B's credential must not alter A's pass, C's journey or the user's certificate. Carrier loss can fan out to all issuers. Propagation, proof of erasure and final financial settlement are distinct milestones.
7. **Separate trust domains.** A reader's ability to verify a credential conveys no signing, load, refund, card-management or payment privilege. Ordinary scans never select PIV, FIDO or bank applications.

### Why this replaces the block model

Pure server references give excellent renewal and replacement but little disconnected assurance. User-editable blocks cannot authenticate the issuer, isolate updates, enforce offline debit limits or establish a transaction order. Fully self-contained copies of every pass make revocation, transfer, backup and cross-device money conservation harder. One applet per pass wastes code and provisioning capacity. One global card number gives every venue a correlation handle.

Store only bounded, independently verifiable state on card. The standard presentation applet provides one common protocol with an independent key and grant per audience. Existing DESFire readers can instead select a contracted native application. Spendable offline money goes in an isolated, reviewed purse or an exclusive venue allocation. A conventional ticket needs its own record only for disconnected validation or redemption. The account can hold many more passes than any one carrier.

### What must be true before committing to production

- **Card.** A named build with controllable domains, verified install and recovery rights, measured usable memory, protected crypto, RF routing and lifecycle support. [Supply evidence](#08-card-platforms-and-procurement-baseline) and [acceptance](#35-procurement-and-product-acceptance) distinguish an evaluation card from this configuration.
- **Reader.** A supported transport can actually reach the chosen application, maintain the required secure session and recover a torn transaction. A phone may be excellent at membership and unsuitable as an isolated unattended financial terminal.
- **Operator.** The operator assigns financial loss, stale revocation, controller outage and exception handling to named parties. No issuer may force another issuer to accept a weaker policy.
- **Integration.** Existing digital passes, tags, API clients and old reader firmware retain their supported behavior. New features activate by version, entitlement and measured capability. No new action appears to an old reader as basic check-in.

[Domain model](#04-ownership-and-domain-model) defines ownership. [Offline architecture](#20-offline-authority-and-reconciliation) defines authority changes. [Backend integration](#32-backend-and-repository-integration) places them in the repository. [Decisions](#01-architecture-decisions) records alternatives and reversal conditions.

---

## 03. What the platform implements today

**Evidence cut, 26 December 2026.** These are static traces of the checkout and tests, including comparisons against fetched Git history. They do not establish what a particular production account, phone or reader supports.

| Reference | Exact Git tree | How to read this chapter |
| --- | --- | --- |
| Local | [06cb6d6fc14f62cf023a2664afa160b1c45c0d92](https://github.com/vladzaharia/passbook/tree/06cb6d6fc14f62cf023a2664afa160b1c45c0d92) | Supplied checkout, sweep 36, migrations through `0523` |
| Main | [0cea716cf562f949d6f1418ce9b21680cfc7fbe3](https://github.com/vladzaharia/passbook/tree/0cea716cf562f949d6f1418ce9b21680cfc7fbe3) | Fetched `origin/main`, sweep 141, migrations through `0606`. Matches the earlier investigation's SHA and contains 4,281 commits beyond local. Target for integrating the design. |

Unless qualified, paths and identifiers refer to main. Below, `scan/`, `passes/`, `nfc/` and other module names start at `src/worker/modules/`. `web/` starts at `src/web/`. Numeric prefixes name files in `migrations/`. The project rules in `AGENTS.md` and `docs/engineering-standards.md` govern layering. `docs/design/platform-architecture.md` and `docs/design/scanner/scanner-architecture.md` describe earlier intent. The conflicts that matter here are resolved by code.

### Platform boundary

| Area | Execution path and durable state | Implication |
| --- | --- | --- |
| Request | `src/worker/index.ts` fetch → `src/worker/app.ts:createApp` → request context, host and scan gates, security headers, API log/version gate → ordered `app-routes-tenant.ts` mounts. `platform/openapi.ts:register` declares the Hono spec and handler. | Extend the Worker and `/api/v1`. Keep schema validation in shared Zod contracts, decisions in services, SQL in repositories. |
| Principals | `auth/routes.ts` OIDC, native and magic link flows, `src/worker/stores.ts`, `platform/auth.ts:requireCaller`, `requireHolderSession`, `requireAdmin`. `users`, `user_emails`, `auth_identities`, `sessions`, `api_keys`, `org_memberships`. Organization sign-on and provisioning use `org-sso/` and `org-scim/`. | Preserve session CSRF, API key scopes, key mode, membership and staff authority. A platform admin role alone conveys no tenant spending permission. |
| Identity | `identities/resolver.ts:createIdentityResolver` and `db-resolver.ts:resolveRow` resolve signing material from `signing_identities` and configured bindings. `passes.identity_id` points there. | This identity signs an Apple pass. Login subjects, people and card keys have different lifecycles. |
| Pass | `0001_platform.sql` plus later migrations. `holders/service-operations.ts:toHolder` derives unassigned, waiting or owned from `passes.holder_email` and `owner_user_id`. `holders/service-attach.ts:attachWaitingPassesForEmail` and attach blocks cover verified attachment. | A holder is a relationship on a pass. There is no authoritative global holder table to extend. Keep unclaimed and guest passes possible. |
| Authority | `platform/authority.ts:grant`, `jobGrant`, `scan/scan-write-grant.ts:scanWriteGrant` and `0052_authority_epochs.sql`. The transaction rechecks current authority and compares snapshots by epochs. Mutations use granted audit writes, including `audit/repo-granted.ts:grantedAudit`, into `audit_log`. | Keep trigger-owned epochs separate from immutable fields, volatile timestamps and credential generations. Denials roll back the guarded write. See `docs/design/authority-epochs.md`. |
| Storage and work | `wrangler.jsonc` binds D1 `DB`, R2 `BUCKET`, `JOBS`, `WEBHOOK_JOBS`, `JOBS_DLQ`, Durable Object `SCAN_HUB`, Workflows, service bindings and Analytics Engine `EVENTS`. `index.ts` delegates queue and scheduled work. `src/worker/jobs/{registry,cron}.ts` own dispatch and timing. | D1 holds business state. R2 artifacts, queue deliveries, webhook calls and live screen traffic have separate failure boundaries. |
| Delivery | `webhooks/{kick,dispatch,deliver,sign}.ts` wake, claim lanes, send and sign deliveries. `0090_webhooks.sql` defines `event_feed`, `webhook_endpoints`, `webhook_deliveries` and `webhook_attempts`. `events/` and `0010_events.sql:pass_events` track pass history. | An outbound event, a pass event and a scheduled `scan_events` row have different meanings. Keep consumers idempotent. |
| Secrets | `platform/crypto.ts:loadKekRing`, `encryptSecret`, `decryptSecret`, `rewrapSecret` and `derivedHmacKey` cover envelopes and scoped digests. `nfc/keyset-seal.ts` adds NFC-specific context. | Preserve existing encrypted compatibility data. New issuer roots require separate custody and operation-level access. |
| Release | `docs/operations.md` and `.github/workflows/deploy.yml` tie production to successful main CI. Auxiliary Workers deploy first. `docs/api.md` and `docs/extending.md` describe scopes, examples, connectors, templates and registry generation. | No deployment or schema change is needed to read this specification. Future RPCs must bridge a version of skew. |

### Issuance, mutation and delivery

1. `POST /api/v1/passes` enters `passes/routes-write.ts:registerWriteRoutes` and `create.ts:createPassIdempotent`. The request and stable hash reserve a retryable operation. `create-release.ts:resolveCreateRelease` and `create-row.ts:createPassRowWithRelease` pin the approved release, tenant, template, identity and inputs.
2. `passes/builder.ts:buildArtifact` resolves the version and either builds a preview or uses `src/passkit/index.ts` exports `buildPass`, `signPass` and `packagePassBytes`. `template_versions` and `template_releases` govern publication. `src/passkit/behaviors/registry.ts` dispatches behaviors such as `term`, `upcoming-events` and `venue-locations`. `src/passkit/template/scan.ts` describes scan actions. A pass rendering rule never confers a new scanner right.
3. `create-row.ts` rechecks authority before `BUCKET.put` and the guarded `insertPass`. D1 holds the artifact reference, release, credential references and business facts. Upload alone cannot issue a pass. `passes/publish.ts:publishPass` and `publish-flow-commit.ts:commitPublishArtifact` publish subsequent revisions. `service-status.ts:setPassStatus` handles void and unvoid. `remove.ts` and deletion have separate implications for device copies and future scans.
4. `apple/routes.ts` serves device registration, change list, current pass and personalization endpoints. `delivery/` handles push and mail. `wallet-providers/wallet-availability.ts:walletAvailability`, `runtime-google*.ts`, `runtime-samsung.ts` and `sync-operation*.ts` implement provider-specific offers, credentials, projections, callbacks and updates. See `0037`, `0112`, `0417–0419`, `0437` and `0503`. Code for Google and Samsung exists. Actual availability depends on release, account, credential, mode and enrollment gates. A Google Wallet pass does not establish Smart Tap acceptance.
5. `bundles/service.ts:createBundle` joins `bundles` and `bundle_passes` (`0011`) for delivery. Individual pass artifacts and states remain independent. `scan/group.ts:actGroup` derives member idempotency keys and records individual outcomes (`0123_bundle_check_in.sql`). A delivery bundle is no proof that everyone entered together.

### Pairing and scope before a read

`scan/pairing.ts:createPairing` creates a short-lived code (10 minutes, HMAC lookup). `routes-pair.ts` exposes preview and `POST /api/v1/scan/pair`. `completePairing` claims the code under a grant, installs a device credential and handles replacement. `setScannerCookie` and the session endpoint provide scanner continuity. `scan/guard.ts:requireScanActor` resolves the caller, CSRF where appropriate, rate and device restrictions, binds the scanning session, verifies staff scope and captures epochs. Credentials for a paired device, a till API key and a scoped console action are distinct.

`0014_scan.sql` defines scanners, staff, events, scans and gates. `0023` adds setups. `0024_scanning_sessions.sql` introduces `scanning_sessions` and `scanning_devices`. `0073` attaches `scan_zones` through `scanning_session_zones`. `0022` and `0074` establish presence and place revisions, with event occupancy in `0165`. The historical `scan_stations` model was superseded. `scan/scan-hub.ts:ScanHub` distributes live state. Admission still requires a guarded decision. `scan/scanner-credential-lost.ts` distinguishes loss requiring repair from configuration drift requiring refresh.

### Ten execution traces

#### 1. Read Basic

The phone shells host the shared `/scan` application. `web/scan/input/native-reader.ts:connectNativeReader` accepts a bridge-v2 `nfc-tag` message as `{method:"nfc",tag}`. External card events use `web/scan/input/reader/reader-source.ts`. The reader source is informational. The machine enters `web/scan/machine/reduce-read.ts:begin`. A door can act directly. A desk can first call `/api/v1/scan/resolve` and then `/actions` under the same prefix.

`scan/resolve-tag.ts:resolveTag` or `actTag` calls `evaluate-tag.ts:tagReadOf`. An incomplete read stops. `nfc/systems/registry.ts:recogniseTag` tries SUN then UID. `systems/uid.ts:UID_SYSTEM.identify` uses `tag-ref.ts:readableUid` and `tagRef`, with a canonical UID and a keyed digest scoped by organization and test/live mode. A qualifying UID takes precedence during recognition. A subsequent unknown UID can still route to a code from NDEF in `resolve-tag.ts:readOf`. With neither recognized tag system, NDEF may also be a code. `planTagReads` checks platform and tenant switches, other mode, stored system, active status, lost state, binding, type, owner and accepted codes. A UID-only read of a stored SUN tag fails. See `scan/tags-reader-source.test.ts` and `tags-assurance.test.ts`.

#### 2. Read TrueTag

A recognized URI enters `scan/tags-sun.ts:verifiedSunId` and `nfc/systems/sun.ts:verifySunTap`. A successful cryptographic check supplies the tag reference, counter and key version. `planTagReads` checks the stored reference and `sunUse`. Resolve is a preview. The action claim in `scan/act-claim-grant.ts:claimGrant` checks freshness and `sunSeenOnGrant` consumes via `nfc/repo-sun.ts:consumeSun` or records a narrowly scoped follow-up. A later refusal can therefore leave a used counter. No general replay grace applies. See [formats and provisioning](#06-physical-credential-profiles) and `scan/tags-sun-{followup,uid-fixed,own-key}.test.ts`.

#### 3. Bind one pass

`scan/routes-tags.ts` exposes `/tags/inspect`, `/tags/bind` and binding undo below `/api/v1/scan`. `tags-bind.ts:bindOnScanner` checks assignment rights, the tag read, replay, accepted level, required manager approval and `tags-inspect.ts:cardPass`. A scanned pass and a manual lookup have different possession requirements. Preview returns warnings without binding. `nfc/tags.ts:decideBind` and `policy.ts:bindPolicy` handle moves, limits, type and expiry. `scanWriteGrant` with `nfc/repo-tags-write.ts:addBind` creates or reuses `nfc_tags`, ends the old binding where authorized, writes `tag_bindings` with holder generation and owner, and records SUN state when relevant. Same-key retries replay. Binding alone needs no change to the tag. `nfc/enrollments.ts:requestEnrollment` also supports a remote request to a scanner with a 90-second lifetime. See `tags-bind-replay.test.ts` and `tags-policy-enroll.test.ts`.

#### 4. Bind a user

The same path with `binding:"user"` requires `assignAll` authority and an active owner account. An email alone cannot satisfy it. The row retains an anchor `pass_id` and `user_id`. `scan/repo-tags-resolve.ts:tagPassIds` expands it at use time to undeleted passes owned by that active user **in this organization and mode**. Credentials are not copied onto the tag. A pending transfer cannot qualify by user expansion. `0088_nfc_tags.sql:passes_tag_bindings_follow` can move the anchor to a remaining owned pass or end it. See `tags-resolve-users.test.ts`.

#### 5. Select the pass

`tagCandidatesStmt` reads at most eight candidates, active before voided/removed, then creation time and ID. `planTagReads` filters commitment, policy and type. `scan/tag-choose.ts:chooseTagPass` drops NFC-disabled channels, respects an in-set pin, narrows by session and event, then ranks inside, active, member before guest, anchor, age and ID. An inside pass alone answers to prevent a second admission. Otherwise up to **four** are evaluated, stopping on an acceptable action. The first success, then heads-up, then first refusal wins. There is no general request for the user to choose at this point. A desk can see unchecked candidates. This can miss the fifth valid evaluation or ninth loaded row. See `tags-resolve-flow.test.ts` and [replacement rules](#07-select-a-right-before-executing-an-action).

#### 6. Check in

`scan/routes.ts` accepts `POST /actions`. `act.ts:act` and `act-claim.ts:requestHashOf` handle scoped idempotency. A tag request hashes its keyed reference. A completed retry replays the stored target. `claimOnGrant` inserts the pending scan. `resolve-evaluate.ts:evaluate` checks eligibility, channel, accepted codes, event, access, presence and approvals. `act-approval.ts:executeApprovedAction` leads to `act-check-in.ts:commitCheckIn`. `act-check-in-success.ts:commitCheckInSuccess` builds gate, occupancy and held variants. Main's `act-check-in-grant.ts:openCheckInGrant` calls `scanWriteGrant` with release, pass, actor, event, access and credential checks. `capacityOf` uses `repo-gates.ts:capacityFullPredicate`. `act-check-in-statements.ts:addCheckInStatements` ties the winning gate to presence, finalized scan and effects. A racing admission or changed authority cannot be resolved by an earlier green preview. See `gate-claim-cas.test.ts` and `events-presence.test.ts`.

#### 7. Change a value

The same claim and approval path calls `act-value.ts:commitValue`. `effects-value.ts:valueRequestIssue` and `valueEffect` handle `add`, `take`, `set` and `use_up`, stamps and money-shaped input precision. `act-value-guard.ts` enforces caps. On a changing pass `publishPass` recomputes the effect against the current version. `act-value-statements.ts:addValueStatements` attaches gate, scan and event changes to the publish grant. A held or unchanged branch still records its proper result. `undo-value.ts` handles undo. These are pass mutations. They have no matching liability, clearing or merchant settlement accounts. See `act-value-{race,approval,set,stamps}.test.ts`.

#### 8. Decide offline

`src/shared/scan-offline.ts:offlineModeOf` maps to `stop`, `decide` or `list`. `scan/offline-policy.ts:requireOfflineList` limits lists to a paired device, entry-only, single or daily check-in, no zones, no access manifest, no value actions. `scan/roster.ts:rosterFor` pages scoped hashes, status, refusal and entry state, with a server stamp. The cap is 50,000 hash entries and the TTL is 24 hours. A rolling handle in a list does not provide online freshness. Main adds typed QuadCode handling with staff review.

`web/scan/machine/reduce-read.ts` excludes `input.tag` from the offline code branch and returns `TAG_OFFLINE`. `offline/controller.ts` requires a code. `offline/decide.ts` handles a listed entry, a refusal or a staff decision. `queue-store.ts` and `seal.ts:openSealer` protect queued code evidence before a positive local outcome and the roster is marked in. An unavailable seal prevents durable queuing. This is neither an offline SUN verifier nor an offline UID binding resolver. See `offline-roster.test.ts`, `offline-seal.test.ts` and `web/scan/offline/offline.test.ts`.

#### 9. Synchronize

`web/scan/offline/sync.ts:syncQueue` sends up to 50 items per batch and removes answered keys only. `scan/routes-offline.ts` calls `batch.ts:syncBatch`. It authenticates the device, orders by client timestamp and original position, reads prior outcomes, opens sealed codes, checks roster evidence and time/session windows, clamps implausible times and re-enters the action path where allowed. Main distinguishes a confirmation of an uncertain online attempt from a new offline act. `repo-roster.ts:recordOfflineRead` records the device's decision and conflict against server outcome in `scan_offline_reads`. A staff claim is distinct from live attribution. Old reads can end without an effect. An already-open door cannot be physically undone by a later conflict. See `offline-batch.test.ts` and `offline-timing.test.ts`.

#### 10. Transfer or rotate

`holders/routes.ts` → `service-operations.ts:changeHolder`, or `service-rotate.ts:rotateOwnPassCredentials` → `passes/credential-transfer.ts:startCredentialTransfer`. A fresh build checks the approved release, target authority, old and replacement references and tombstones. A static collision may require reissue. `repo-credential-transfer.ts:startTransferBatch` records a pending transfer, advances credential and link generations, rotates the download reference, retires old evidence in `pass_credential_tombstones`, clears affected registrations and queued work, and ends pass bindings on holder change. Same-holder rotation can keep bundle membership. `finishCredentialTransfer` waits for retirement proof, rebuilds the approved artifact, then `repo-credential-transfer-finish.ts:finishTransferBatch` settles it. A deferred finish stays pending. See `0042_pass_credential_generation.sql`. `passes/pass-replaced.ts:replacementOf` separately follows replacement links. Neither operation replaces the silicon.

### Differences that affect a build

| Concern | Local | Main |
| --- | --- | --- |
| NTAG | `program.ts:genuineUid` and blank-program recovery exist. | Adds `0524` rekey, `0531` Basic write holds, `0552` jobs, `0556` program link and `0571` keying, including `nfc/tag-job-start.ts`. |
| Scanner | Grant logic is in the check-in success path. | Extracted `act-check-in-grant.ts`, additional accepted-code and identify rules, including `0564` and `0576`. |
| Offline | Sealing already appears in `0521`. | Extends `scan-batch-item.ts` with identify origin, roster and reconciliation rules. Raw tags still stop offline. |
| Billing | `0467` provider, credits and outbox. | Adds `0528` statements and `0529` collection. Still organization billing. |
| Apple VAS | Native bridge recognizes the source. | Both trees' `native-reader.ts` answer `apple-vas` with error and `unsupported()`. The `vas_keys` schema, `src/shared/contracts/nfc.ts` and a native probe do not establish a working VAS acceptance service. |
| Signed records | Shared codecs and contracts present. | Same distinction between codecs and reachable offline paths. See [credential profiles](#06-physical-credential-profiles). |

[Repository changes by module](#32-backend-and-repository-integration) maps this evidence to the proposal. [Payments](#25-paying-a-participating-merchant-by-reference) separates the existing Stripe recipes from merchant collection.

---

## 04. Ownership and domain model

**Proposed extension.** Keep account, holder, pass, organization and staff records. Add a protected person and carrier registry, tenant-scoped credential bindings and explicit rights for the cases a pass alone cannot express. This is a logical model. [Database](#33-records-constraints-and-transaction-boundaries) defines storage boundaries.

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

### Terms and records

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

### Relationships that must survive change

- The issuer, service operator, scanner operator, merchant of record and funds custodian can all be different. An explicit delegation names both parties, allowed purposes, territory or venue, keys, data fields, expiry and loss owner. There is no transitive default.
- The primary account holder can manage a dependent, hold two tickets for different seats, own multiple cards and also work at the rink. A guardian delegation specifies affected passes and allowed operations. Never infer family, staff or billing authority from shared email or custody of a card.
- A digital and physical credential can point to the same unlimited benefit. When both can consume a unit, they must call its one writer. If offline state moves to one of them, the other sees the restriction. A replaced device receives new keys and an incremented binding generation.
- An unclaimed visitor credential has a bounded pass or visit binding and a return deadline. It cannot silently become a permanent organization subject or expose all passes upon account creation. Linking requires verified control and explicit expansion.
- Household and guest admission select individual rights. A staff door requests a staff access right, a public door requests membership, a staff login requests authentication. Passing one policy does not satisfy either of the others.

### Typical footprint for the running case

The rink issues one membership access right, one rental counter with ten units, two different game pass IDs and a separate staff audience. It associates a financial wallet with the customer's program subject. The gym issues a recurring membership with location permissions, a locker lease and a distinct guest right. Transit signs a zone/product pass and a concession claim and holds a transport account. The convention issues one badge, several zone rights and one right per extra experience. A central personal claim, payment agreement, signing certificate and optional authenticator are all independently consented.

A general reader never enumerates this inventory. The convention receives a badge proof and whichever restricted-area facts it is authorized to see. The rink retains no mapping to the gym's identifier. [Selection](#07-select-a-right-before-executing-an-action) follows this person through each interaction.

---

## 05. Identity, disclosure and recovery

**Decision.** Keep the recovery directory private. Create an independent random subject per organization and mode, and a new random 128-bit handle and non-exportable key per credential audience and issuance. Do not derive a public identifier from an email, UID, account ID or global certificate. Where a verifier needs no continuity, issue short-lived audience-specific claims without a stable customer number.

### Enrollment and proofing

| Assertion | Issuance evidence | Release rule |
| --- | --- | --- |
| Account control | Verified sign-in subject or email, plus fresh step-up for a sensitive change | Enough to manage low-risk linked passes. Never label it legal identity verification. |
| Organization relationship | Approved roster or contracted upstream system, verified administrator, issuer and end date | Present only to the designated program. A staff credential has its own purpose, audience and termination feed. |
| Verified identity | Document and source validation, applicant binding, proofing provider transaction reference, assurance policy, date and review status | An authorized issuer signs each approved claim. Preserve the verification result and minimal evidence reference instead of a document image by default. |
| Name and photo | Separately approved source and freshness, with correction and removal route | Display the name or fetch a short-lived authorized photo only on an eligible staffed screen. Avoid biometric templates. |
| Age threshold | Verified date or assertion from trusted issuer, jurisdiction, policy and civil-date rules | Release only an affirmative threshold result with its validity period, such as `age_over_21`, unless a separate purpose requires the date. |
| Dependent or guest | Issuer or guardian delegation, sponsor, permitted venues and limits | Distinct scoped right. No inherited household history or personal identity fields. |

Adapt proofing to relying-party risk using [NIST SP 800-63A-4](https://pages.nist.gov/800-63-4/sp800-63a/ial/) and federation controls in [SP 800-63C-4](https://pages.nist.gov/800-63-4/sp800-63c/Federation/). Record actual proofing, authenticator and federation assurance separately. No assurance level follows automatically from the chip.

1. The portal authenticates the account and presents the organization, purpose, requested fields, duration, audience and alternatives. Staff initiation creates a pending invitation. It cannot link an unrelated account.
2. The recovery service verifies control of the source pass, the proposed receiving account and carrier, and applicable proofing. Bind newly generated keys to the issuer and audience. Confirm the carrier with a one-time delivery code or attended handover, never a visible serial alone.
3. Create a scoped mapping and consent event, then let the issuer issue the minimum assertion. The tenant sees its subject and the legal identifiers it must already hold. Cross-organization recovery uses a separate restricted lookup, with purpose, attribution and rate limits.
4. A changed source, dispute, withdrawal or invalid proof ends future issuance and triggers per-audience revocation. Expire local presentation grants at the shorter of claim validity, consent lifetime and policy horizon. Withdrawal cannot recall a previously disclosed name.

For example an age verifier asks only whether the visitor meets the threshold today in the specified jurisdiction. The issuer computes the answer using the applicable calendar rule, records which rule it used and creates a short-lived signed result. The card binds that result to the reader challenge. A cached negative result expires no later than the next eligibility boundary. Unknown evidence, clock or trust root means **unable to verify**, never a claim that someone is underage.

### On tap

A passive card lacks a display. A tap can exercise a pre-authorized, narrowly scoped disclosure such as a particular gym membership. A new audience, new field, identifying photograph, exact date of birth or sensitive claim requires a trusted phone prompt or attended confirmation before release. In its absence refuse or use an independent document check. Neither a reader-provided string nor an unconditional PIN entry proves informed consent.

For online verification the issuer resolves an authenticated audience handle to allowed fields. For disconnected verification the reader checks a signed, holder-bound assertion, issuer chain, audience, expiry, revocation snapshot, purpose and fresh proof. The consenting holder’s trusted client can pass a single-purpose short-lived opaque right reference to the verifier before the tap. Without a reference or a consented scoped index, require online authorization. Never preload an entire membership directory or raw proofing records to support one age decision. If the transaction needs both a claim and a membership, complete the claim separately and pass the transaction a short-lived eligibility decision tied to that request. Avoid correlating issuer handles in logs.

A linkable public UID, stable RF parameters, card application list, common certificate chain, timing pattern or unprotected PIV object can defeat pairwise privacy. Require random radio IDs and restricted application discovery where the product permits them, block raw identifier export through the bridge, keep signed responses confidential, and limit issuer access to one audience. A fixed-UID Basic card cannot meet an unlinkability requirement. A DESFire reader with a shared verification key is trusted within its application. A party operating several programs can still correlate behavior. Do not promise anonymity.

### Interoperability boundary

- [W3C Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/) is a Recommendation describing issuers, holders and verifiers. Use supported credential and proof formats when exchanging with a partner. The data model alone supplies no trust list.
- [OpenID4VCI 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0-final.html) and [OpenID4VP 1.0](https://openid.net/specs/openid-4-verifiable-presentations-1_0-final.html) are final issuance and presentation protocols for compatible software wallets. Offer them through a companion client. A passive ISO-DEP application does not run an OAuth user journey.
- [RFC 9901](https://www.rfc-editor.org/rfc/rfc9901.html) specifies SD-JWT. It can reveal selected signed claims with key binding where required. It does not compute a new age predicate from a hidden date. Have the issuer include the predicate or use an accepted alternative proof scheme. Reuse of a signed credential can link presentations.
- [ISO/IEC 18013-5:2021](https://www.iso.org/standard/69084.html) defines a mobile driving licence application. Use an authorized mdoc verifier and the applicable issuer trust framework where accepted. A private card does not become a licence by reproducing fields. The proposed compact card profile is for contracted verifiers.

**External acceptance requires a relying-party decision.** Register the issuer, evidence sources, accepted assurance, namespace and certificate policies. Agree trust anchors, reader authentication, verification software, liability, revocation latency, identity disputes, redress and legal recognition. A government application additionally requires the responsible authority's issuance mandate, designated profile, accredited proofing, certification and operational audit. When these are absent the verifier may accept a private membership or reject the proof.

### Recovery and multiple devices

Require a second authenticator, recovery codes held separately or re-proofing appropriate to the highest requested action. High-risk account changes require independent notice, risk controls, a cooling period or attended review. Never use the missing card as the sole recovery dependency. Never auto-merge accounts with matching names or unverified addresses.

A person can replace a carrier while retaining their organization relationships. The recovery service discloses new enrollment requests only to participating issuers. Each issuer may demand fresh verification. Issue new keys, revoke prior handles and propagate loss to verifier bundles. Keep unaffected devices active under their own credentials. Unspent offline allocations on a missing carrier remain reserved until positive close or loss treatment. Revoke a lost signing certificate, keep validation evidence for earlier signatures, and generate a new key. [Lifecycle](#19-enrollment-issuance-and-end-of-life) and [security](#31-security-consent-and-privacy-controls) specify the corresponding transitions.

---

## 06. Physical credential profiles

A profile describes evidence a reader can collect. It does not decide whom to admit. The first two rows describe today's tag systems. The last three are design targets. Prices and orderability are separated in [costs](#36-cost-model).

| Profile | Evidence after successful read | Local decision ceiling without a network | Preferred use |
| --- | --- | --- | --- |
| Basic | Identifier. A matching written link adds consistency only. | Staff-reviewed match to a current list, if explicitly enabled in the proposed extension | Library lookup, low-risk check-in, assisted loan |
| TrueTag | NTAG 424 DNA SDM with authenticated tag data and accepted counter at the verifier | Existing raw-tag path stops. A provisioned venue verifier could check SDM inside its own counter domain. | Online membership, staffed ticket gates |
| Java Card | Proof from a non-exportable audience key bound to the transaction, plus issuer grant when needed | Offline public verification, bounded mutable rights with an approved applet | Multi-issuer membership, tickets and private identity claims |
| DESFire EV3 | Application-specific AES authentication and protected file response | Local SAM or equivalent approved verifier, with protected state when authorized | Doors, lockers, transport and high-throughput gates |
| Dual | Exactly one of the previous two secure environments per action | Selected environment's ceiling | One carrier where existing infrastructure needs native DESFire |

A digest in the database, an NFC technology name, an NFC Data Exchange Format (NDEF) record, and successful application selection are all insufficient for live authentication. A successful tag proof alone says nothing about consent to purchase.

### Basic today

`src/shared/contracts/nfc-tag-read.ts` accepts hexadecimal UIDs of 4, 7, 8 or 10 bytes. Technology hints are A, B, ISO-DEP, V, F and unknown. Eight bytes covers ISO 15693 and FeliCa IDm. ISO 15693 is canonical MSB first with leading E0. `canonicalTagUid` converts a known LSB-first source. `src/worker/modules/nfc/tag-ref.ts:readableUid` rejects reader-declared random identifiers and four-byte 08-prefixed values. `normalizeTagId` handles configured decimal and reversed wedge forms. Preserve leading zeroes. A four-byte non-unique ID can collide. See [NXP AN10927 §§2–3](https://www.nxp.com/docs/en/application-note/AN10927.pdf).

The UID-only binding needs zero user bytes. `tagRef` uses the `nfc-tag-ref-v1` derived HMAC key over the organization, mode and lowercase hex. Only a four-character digest hint is shown. Keep the old derivation stable until references are migrated on a verified re-presentation. Scoped database references cannot hide a fixed radio UID from two observers.

On main, `src/shared/contracts/reader-allow-write.ts:TYPE2_CHIPS` lists NTAG213/215/216, MF0UL11, MF0UL21 and MF0ULC command layouts. [NXP NTAG21x specifications](https://www.nxp.com/products/NTAG213_215_216) give 144/504/888 user bytes respectively for the three NTAGs. `nfc/tag-writes.ts:tierOf` takes a UID-only link path for Classic, routes a recognized 424 or SUN to programming, and allows writable Type 2, 4 and 5 links subject to capacity. A contract accepting a Type 3 identifier does not imply a supported Type 3 write. An untested reader/firmware pair remains unqualified.

`startWrite` creates a 120-second hold. `tag-write-ref.ts:writeRef` produces a scoped 22-character reference for `https://passbook.mobile/t/{ref}`. The short URI costs 45 bytes plus tag framing. `tag-write-commit.ts:completeWrite` verifies the tag and link read-back and lock plan before assignment. `tag-write-match.ts:assertLinkMatches` rejects a known local link on another UID. `scan/resolve-tag.ts:readOf` may interpret NDEF on an unknown UID as a pass code. A write password on supported Type 2 chips or an irreversible write lock controls rewriting only.

**Production rule.** Offer Basic only when an issuer explicitly accepts copy and collision risk. Staff can compare an authorized photo, a printed ticket or an independent signed-in confirmation. No unassisted secure doors, privileged staff sign-in, monetary debit, key recovery or claim of personhood. If a specific secure record or application was identified, a failed read is terminal for that encounter. A newly issued Java or DESFire card must never also acquire a Basic registration as a convenience fallback.

### TrueTags today

The registry is `src/worker/modules/nfc/systems/registry.ts:TAG_SYSTEMS`, ordered `sun` then `uid`. `0128_nfc_tag_systems.sql` creates a fixed systems table plus organization tag types. `0129_nfc_tag_sun.sql` enables SUN and adds keysets, versions and per-tag state. The current programmer explicitly recognizes NTAG 424 DNA using `ntag424/apdu.ts:isNtag424` (vendor 04, type 04, subtype 02 or 08 and storage 11). A matching shape must also pass `program.ts:genuineUid`. This is no blanket claim for TagTamper, DESFire SDM or every chip that emits an NDEF URL.

[NXP NT4H2421Gx §§2, 8–10](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) describes the Type 4A device, 416 user bytes split 32/256/128 into capability, NDEF and protected files, seven-byte UID, optional random ID and five AES-128 keys. [AN12196 §§3–4](https://www.nxp.com/docs/en/application-note/AN12196.pdf) distinguishes Secure Dynamic Messaging (SDM) for Secure Unique NFC (SUN) reads from the authenticated session used for programming.

| Step | Repository implementation | Boundary |
| --- | --- | --- |
| Prepare | `program.ts:startProgram` uses GetVersion, UID agreement, NXP originality signature, purpose, authority and keyset gates. `program-auth.ts:authProgram` and `ntag424/ev2.ts` handle authentication. | Originality at provisioning is distinct from freshness at a gate. Do not authorize a user by a chip report. |
| Protect | `program-keys.ts:newKeys` shares K1 within the keyset version for meta-read. K0, K2, K3 and K4 are random per new tag. `program-seal.ts` protects session state. `keyset-seal.ts` protects version and individual key material. | K0 manages configuration. K2 authenticates file reads. An installed tag and its file key are scoped to this issuer's keyset. |
| Write | `ntag424/sdm-layout.ts:sunTemplate` creates NLEN and one URI, `D1 01 LL 55 04` plus ASCII host and path. `program-script.ts:scriptBatch` writes file 02 (ISO E104 under `D2760000850101`), sets SDM offsets/permissions, changes applicable 1–4 keys and K0 last. | `file-settings.ts:sdmFileSettings` uses freely readable NDEF, protected changes, ASCII UID/counter mirroring in encrypted PICCData and equal MAC input/output offsets. A plain read is expected. |
| Prove | `program-commit.ts:resultProgram` checks the read-back with `verifySun` and the required reauthentication proof through `program-prove.ts`. New state is committed under grants. | A successful final command status alone is insufficient. `0210` holds unresolved programs. Main adds rekey and device job paths. Resume the stored intention on the same tag. |
| Present | A URI `https://{allowed-host}/t/{slug}?p={32 hex}&m={16 hex}` is recognized by `sun-url.ts:parseSunUrl` and `systems/sun.ts:sunTapOf`. The stored slug is eight lowercase alphanumerics under `0129`. | The URL carries encrypted PICCData and an 8-byte SDMMAC. Never log or follow it to verify. The parser alone is no authenticator. |
| Authenticate | `systems/sun.ts:verifySunTap` loads the scoped active/retiring key material. `sun.ts:verifySun` checks the decrypted C7 layout, seven-byte UID, three-byte little-endian counter and SDM MAC. File keys can be shared, diversified or looked up per tag. | Reported fixed UID is cross-checked. The identity comes from authenticated data. A stored fixed-ID expectation persists (`0510`). Keyset and mode must agree. |
| Consume | `sunStale` rejects lower key versions and counters at or below the accepted high-water mark. A jump over 1,000 is logged. `repo-sun.ts` places the condition and update inside the scan claim. | Inspection is non-consuming. A narrowly qualified same-actor heads-up can be followed once within five minutes while the recorded counter still matches. A mismatch may burn the proved read. |

A fresh high-water mark means newer than a prior accepted read in that authority. SUN does not challenge the reader, sign an amount, prove who carried the tag, establish distance or synchronize disjoint databases. Unpresented reads advance a tag. Monitor the finite 24-bit range and schedule replacement before exhaustion. A new key version is no permission to reset the server high-water mark silently.

Today `nfc/program-recover.ts` sets a 60-second hold, six authentication attempts and three open programs per scoped count. Main's `tag-job-start.ts:startJobTag` uses job-owned targets for writes/spares and links prepared secure tags. `startRekeyJob` distinguishes keying from rekey. Avoid factories that require handhelds to know issuer masters. For high assurance require secured personalization before distribution. Keep current blank-tag tooling in a controlled issuance boundary with documented custody of every tag it keys.

### Signed records are a separate feature

`src/shared/tag-record.ts` defines a nine-byte header, one to eight eight-byte handles and a 64-byte signature, totaling 81–137 bytes before NDEF framing. `tag-record-sign.ts:recordSignedInput` binds the body to organization, mode, technology and canonical UID. `verifyTagRecord` uses P-256/SHA-256 for supported records. `tag-record-issue.ts`, `tag-record-fit.ts` and `test/vectors/tag-record.json` provide issuance, sizing and interoperability references. `src/shared/contracts/tag-records.ts` includes lifecycle states, roster keys, choices and batch evidence. A valid static signature binds issued content to the reported identifier. It cannot establish that this particular presentation was generated by the original chip.

Main's `tag-writes.ts:startedOf` returns `record: null`. The built-in bridge normalization in `web/scan/input/native-reader.ts` constructs a tag without those record bytes. `reduce-read.ts` excludes tags from offline decision. `scan/batch.ts:syncBatch` processes codes and seals, with no corresponding complete tag proof path. Treat those contracts as reusable formats. Do not advertise production offline authentication on their strength. When adding support, decode the bridge's base64url representation before applying the raw-byte sizing formula, and verify the actual bytes written on each transport.

### Migration contract

- Keep `nfc_tags`, historical bindings, keysets and counters intact. There is one active binding per tag row. `0128` limits active pass bindings to four per pass, active user bindings to four per user per organization and mode, with type-specific limits of one to four. `nfc/tags.ts:TAGS_PER_ORG_MODE` is 50,000. These are distinct from selection limits.
- Preserve existing test/live separation, tag-type policy, loan windows, holder loss reports, import, remote enrollment, read-back verification and refusal codes. A rebinding never upgrades evidence.
- Basic can represent unrelated tenant rows if independently enrolled, with radio-level correlation. The present SUN URL identifies one keyset. Do not distribute its key among unrelated tenants. Replace with a new audience credential for each issuer or contract a single verifier for an explicitly federated scheme.
- Add richer profiles through [typed evidence](#34-api-bridge-and-event-contracts). Keep legacy `TagReadSchema` and tier enums compatible. Move effective decisions to the [same selector](#07-select-a-right-before-executing-an-action) for online and delegated modes.

---

## 07. Select a right before executing an action

**Decision.** The reader knows its purpose. A credential opens a scoped search, never an ordered list of commands to try. All channels use the same eligibility and ranking policy. The user can explicitly choose a different eligible product. A refusal never authorizes a more costly alternative.

### Start from the current selector

Retain `src/worker/modules/scan/resolve-tag.ts:{resolveTag,actTag}`, `evaluate-tag.ts:planTagReads`, `tag-choose.ts:chooseTagPass`, `admits.ts:narrowToPass`, `resolve-evaluate.ts:evaluate` and `repo-tags-resolve.ts:tagBindingCheck` as integration points. The current eight loaded rows and four attempted evaluations constrain correctness, even before adding card applications. A fifth evaluated candidate can be the first valid one. The ninth row can be the first one for the right event. Increasing either number only changes the failing case.

#### Proposed resolver

1. **Freeze intent.** From the authoritative scanner setup, resolve tenant, test/live mode, audience, session, event or location, direction, requested action, resource, quantity and minimum evidence. Forbid a generic `auto` from crossing between admission, access, value, transit, identity, enrollment and purchase. On a multi-event scanner, use the known performance or explicit event choice when more than one performance would consume a ticket.
2. **Identify narrowly.** Authenticate one permitted profile. Resolve the live binding and its generation. Legacy pass scope yields one candidate. Legacy user scope yields owned passes through the existing join. A new subject binding yields only authorized issuer relationships. Exclude revoked or pending-transfer rows and enforce channel, type, mode, template, recipient, guest and consent restrictions. Do not reveal an excluded candidate on a door display.
3. **Index eligibility.** Project `service_rights` by tenant, mode, subject, audience, resource, purpose, action and product class. Maintain a subject selection revision in the same write as issue, transfer, policy-affecting edits and loss. Indexing is an optimization. If a projection watermark trails its source, rebuild synchronously or use complete source pages. A delayed queue update can neither grant nor turn a hidden paid option into the best result.
4. **Match exact constraints first.** Apply the actual session and event match, time and place, ticket occurrence, line item, amount, unit and requested direction. For exit and anti-passback consult existing presence before another entry. Respect existing one-person behavior except for an explicit group right. Re-entry follows the original ticket and visit.
5. **Search in priority classes.** Within the operator's allowed products, an explicitly pinned right wins if still eligible. A pin requires a fresh authorized choice continuation or a beneficiary-specific preselection with the same consent checks. Legacy `input.passId` in `resolve-tag.ts` is a hint. It provides no proof of deliberate consumption. In the new policy cohort recompute the complete ranking before accepting any uncommitted legacy action. Refuse unsupported choices or require an upgraded client. Otherwise prefer a qualifying included or unlimited benefit, then a specifically intended entitlement, then an expiring finite nonmonetary unit where policy permits. Use named service restrictions before generic benefits. Guest products require guest intent. Money requires a separate purchase except for the specifically agreed travel tariff under a signed transit intent. No general linked-card fallback. Apply a stable expiry, issuance time and ID tie-breaker only to economically and operationally interchangeable rights.
6. **Evaluate, then choose.** Read ordered keyset pages of 32 narrow rows plus one extra row to detect continuation. Fetch detailed facts in batches for the best remaining class. Verify live eligibility with the existing rule engine. Continue until a unique safe winner is proved or all relevant classes are exhausted. Hold a complete equivalence class when a seat, refund rule, beneficiary or future value differs. An unresolved higher-priority check cannot justify moving to a paid class. If an execution budget ends, return a resumable pending search or require a specific pass. Never return a false negative or spend the first partial hit.
7. **Commit against current state.** Bind the chosen IDs and count, policy, holder and credential generations, subject revision, event, gate and conditions to a short-lived single-use continuation. Recheck the existing authorization grant and affected rows in the write. If a free right appears, the price changes or a ticket transfers, invalidate the selection. Restart with a new challenge and user decision when consequences change. Replay a final receipt by transaction ID without rescanning or running selection again.

#### Intent classes

| Case | Automatic | Ask or stop |
| --- | --- | --- |
| Unlimited membership plus paid single | Use membership if it covers that exact service and no new charge | If unavailable, explain the remaining single use and require confirmation. No silent spend after hours or stale data. |
| Two identical general-admission tickets | One oldest qualifying ticket only if the event authorizes single automatic admission | A second ticket requires explicit quantity or independent presentation. A bounce is never quantity two. |
| Reserved seats or differing benefits | Previously selected seat or beneficiary only | Present masked seat or product choices on a private display. Reset when choices expire. |
| Already present | Route explicit exit to the original open visit | Refuse another ordinary entry even if a second membership qualifies. Group entries use independent ticket identities. |
| Staff plus customer | Match the door's audience and verified role | Staff credentials confer no concession discount unless an explicit policy grants it. |
| Offline | Use the same priority order within a provably complete grant scope | If coverage is incomplete, do not assume a prepaid benefit is absent. Request another authorized channel or reconnect. |

Legacy `src/shared/contracts/nfc-tags.ts:ScanTagSchema` caps both optional `count` and `passes` at eight. Omit both fields when the complete result would exceed those bounds. Never use a truncated view to drive selection.

The online resolver can follow a continuation internally. A displayed choice returns opaque, scoped tokens tied to the original transaction. Keep tenant pass IDs private. For equivalent candidates an ordered index can prove that no higher class remains without loading every pass. For non-equivalent candidates show a paginated chooser. The search cursor carries the snapshot revision, last sort tuple, purpose, principal and expiry under server authentication. A cursor never authorizes redemption.

### One card at four organizations

The following fixtures use one combined carrier with Java presentation credentials for audiences A-public, A-staff, B, C and D. B's locker and C's validators are contracted native DESFire applications. The Java purse is allocated A concession value **only**. The C balance is a different operator account. A personal claim is requested separately. The signing path uses an opt-in compatible credential or companion. None of these combinations asserts that a retail card ships this way.

| Visit and known context | Selected proof and eligibility | Effect and confirmation | Disconnected behavior |
| --- | --- | --- | --- |
| A public skate, public admission, one skater | Java A-public proof. The backend matches session, open hours and season membership. Game tickets, rental and staff audiences do not qualify. | One visit and scan, no payment or card write. No prompt. | Signed season grant plus in-date local policy can show eligibility. Exact occupancy requires the venue. |
| A hockey game, one seat | Java A-public. Event filter selects T1 and T2. Public skating membership excludes this event. | Choose a seat when different. One ticket gate and one scan. Preserve the other. | Local venue can commit, or redeem the one exclusively allocated ticket on card. Otherwise refuse strict entry. |
| A hockey game with a guest, both tickets still unused | Same event. Holder chooses two and confirms the two seats. A companion needs an independent admission unit. | One group intent with two child effects and two passage tokens. One atomic reservation at the designated writer when sold as all-or-none. Record each gate separately. | Exclusive local allocation or one atomic card update covering both. If split across writers, no all-or-none offer. |
| A guest arrives after T1 was used | Staff starts an explicit additional admission. Match T2, show one remaining. | One new child admission after approval. T1 cannot admit again. A duplicate of the previous request replays T1's receipt. | Same authority as T2. Guest cannot reuse the member's presence. |
| A equipment rental, take one pair | Java A-public selects the rental package, never the season right. Check ten remaining and the equipment ID. | One checkout records the pair and `take 1`, leaving nine. Staff confirms item. No online card write. | Venue controls inventory. Isolated operation requires both allocated equipment and a card-held rental unit, or staff refuses checkout. |
| A concessions, USD 12.50 | Dedicated POS intent shows amount. Select Java purse for its reserved allowance, or online wallet or linked agreement chosen before final confirmation. | One purchase, one funding source. Purse commits its balance and receipt on card. A linked charge has no card balance write. | Purse or exclusive venue allowance. The USD 10 merchant-credit cap excludes this sale. Never switch after an uncertain debit. |
| A staff entrance | Staff audience only, Java A-staff challenge plus current role, schedule, door rule and step-up where required. | One access decision, then one controller request. No customer pass debit. Passage sensor updates presence. | Controller policy and revocation horizon govern. A public membership cannot open the door. |
| B gym, second location | Java B. Resolve recurring membership, paid-through grant and location set. | One visit. No prompt or stored-value write. | Current signed locations and term suffice for a soft visit. Exact cross-site anti-passback needs coordinated state. |
| B guest | Java B plus explicit sponsored-guest intent. Validate sponsor present and unused guest right. | Confirm guest. One independent guest admission and occupancy unit. | Use a local writer or exclusively delegated guest unit, else no single-use claim. |
| B locker 17 | Native B application with SAM and protected lease handle. Local controller checks locker, owner, lease interval and direction. | One unlock attempt, sensor event and local audit. Update a lease only on assignment or return. | The locker controller owns this lease. Deny an unknown, expired or untrusted-clock claim. |
| C boarding and exit | Native C application. Validate monthly product, zone and concession. Use money only under the operator's fare agreement for uncovered travel. | One tap-in and, on a distance service, a separate tap-out. Update open journey on card only in card-based mode. A covered ride costs zero. | Cached monthly grant or exclusive card travel state. Account-based deferred travel is operator risk, subject to limits. |
| D convention | Java D plus weekend, date and zone. Check the badge at entry, permission at each restricted door and purchased workshop at its own reader. | Separate visit, zone and experience transactions. Only the experience consumes its independent right. | Cached badge for low-risk areas. No restricted entry without current cloud status. Venue or exclusive card state for the workshop. |
| Personal age check | Dedicated identity intent requests one audience-specific threshold. No other pass fields. | One authorized disclosure and minimal audit. New requests need explicit consent. | Only pre-consented bounded claims and a trusted verifier. |
| Sign a document | User selects the document and certificate in the trusted client. Select a qualified PIV or isolated signing application. | One explicit signature following preview and fresh authorization. Save signed document and audit reference. No scan or pass mutation. | Local signing may succeed. Trust status and timestamp may remain pending. See [signing](#27-personal-signing-and-service-authentication). |

When the reader needs two actions, for example membership plus concession purchase, it must issue two clearly distinct intents. A single combined response can contain the right and the proof used to verify that right. It must never conceal a second business action.

### Boundary fixtures

| Fixture | Expected result |
| --- | --- |
| Candidate 5 is the only open-hours membership after four closed ones | Use 5, including when a paid option follows. |
| Candidate 9 matches the game after eight passes for other events | Select 9, no code fallback. |
| Candidate 33 or 257 is an unlimited match after earlier paid passes | Use included coverage or return pending until proven. No debit. |
| Five or nine valid products, requested beneficiary is fifth or ninth | Resolve by context or explicit pin, even across a page boundary. Never select a different seat. |
| Same subject has 1,024 eligible non-equivalent tickets | Stable private pages, explicit choices, no unbounded APDU list or automatic spend. Changing ownership invalidates the cursor. |
| List contains only stale paid units, term refresh is missing | Mark coverage incomplete. No paid fallback. |
| Two gates submit T1, one retries T1, another explicitly requests T2 | At one writer exactly one winning T1 effect, retry returns that effect, T2 independent. Disconnected replicas without exclusivity must not claim this guarantee. |

---

## 08. Card platforms and procurement baseline

**Decision, 26 December 2026.** Standardize the programmable family on a dual-interface ID-1 card. Request the same controller and OS for the Java-only and combined editions. Buy a licensed DESFire implementation on the combined edition only when a participating system actually needs DESFire. Keep standalone EV3 as the small, interoperable option. Product and standards evidence below comes from published documents. No sample has been measured for PassBook.

### What the names specify

A controller, card OS, configured mask or image, applet package, inlay and finished product are different order items. The issuer needs rights to the last four. An ISO/IEC 7816 contact module on the surface says nothing about which applications the operating system exposes over NFC.

| Choice | Documented evidence | PassBook disposition |
| --- | --- | --- |
| NXP SmartMX3 P71D600, JCOP 4.5 | [NXP’s Swissbit account](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION) identifies this combination under JCOP ID 2 with DESFire EV3 on one secure element. | Proven family combination, custom integration needed for our applications. |
| NXP JCOP ID 2 | [NXP fact sheet, p. 2](https://www.nxp.com/docs/en/fact-sheet/JCOPID2A4FS.pdf) lists Java Card 3.0.5 and GlobalPlatform 2.3. Secure Biometrics offers 250/350/450 kB, the Secure Element Management Service (SEMS) variant 350/450 kB. Both list optional MIFARE including EV3. | Specify the updatable SEMS edition at 450 kB. Require supported field servicing and a contractual rollback/reissue path. Ordering the edition alone grants no update credentials. |
| NXP SmartMX3 P71D321, JCOP 4 | [Controller options](https://www.nxp.com/products/SMARTMX3-P71D321) include DESFire EV2. [Secure ID OS brief, p. 2](https://www.nxp.com/docs/en/brochure/JCOP4SECIDAPPA4.pdf) describes up to 180 kB before extras and optional EV2 up to 8 kB. [J3R180](https://www.motechno.com/product/j3r180-dual-interface/) is a smaller development alternative. | Compatibility reference for EV2 fleets. Controller options may exceed OS options. Insufficient for the full memory target. |
| NXP JCOP Pay / PayPlus | [NXP](https://www.nxp.com/products/security-and-authentication/jcop-for-payment-and-identity/jcop-pay%3AJCOP-PAY) lists 200/450 kB respectively and DESFire EV3 with Classic on PayPlus. | Reconsider with a sponsoring payment issuer only. Payment acceptance and delegated applet rights need separate approvals. |
| Infineon SECORA ID V2 | [Product brief](https://www.infineon.com/assets/row/public/documents/30/45/infineon-secora-id-v2-final-productbrief-en.pdf) gives SLC38, Java Card 3.1 Classic, GP 2.3.1, dual-interface module option. | Second-source Java-only tender. Verify memory, exports, key ownership and servicing. No combined EV3 claim here. |
| Thales SafeNet IDCore | [Thales](https://cpl.thalesgroup.com/access-management/idcore-java-card) distinguishes 3140C (dual, Java Card 3.1, GP 2.3.1) from 3140 (3.0.4, GP 2.2.1), 140C (contact only) and 3230 (dual, 3.1.0, GP 2.2.1). | Qualify 3140C for a second implementation if it meets the capacity and channel tests. A suffix changes the contract. |
| jNet Javelin OS | [Vendor platform](https://www.jnet-secure.com/javelin-os) advertises Java Card 3.2 and GP 2.3.1 on Infineon SLC platforms. [Licensing model](https://www.jnet-secure.com/) targets card manufacturers. | Separate [post-quantum evaluation](#29-hardware-backed-post-quantum-signing). A platform licence provides neither a finished ID-1 card nor DESFire rights. |

### Production configuration to request

These are **acceptance requirements**. The complete configuration still requires an order code and measured evidence.

| Layer | Required configuration | Evidence to obtain |
| --- | --- | --- |
| Body and interfaces | ISO/IEC 7810 ID-1, 0.76 mm nominal, printable composite, contact ISO/IEC 7816 T=1, ISO/IEC 14443 Type A parts 1–4 (T=CL), ISO/IEC 7816-4 APDUs on both. Require privacy-preserving random RF ID in normal mode. | Production module and antenna drawing, inlay lot, ATR/ATS, RF conformance report, account for card printer and laminate. T=0 or Type B may be options only. |
| Controller and build | SmartMX3 P71D600, JCOP ID 2 SEMS, JCOP 4.5, contact-capable variant, 450 kB class. | Exact OS core, ROM, build, patch, configuration and options. Obtain a signed deviation list before considering an alternate build. |
| Java | Classic 3.0.5 API, compact CAP 2.2, GP 2.3.1 requested, issuer-controlled loader and security domains. | Matching export files, libraries, licence and bytecode verification evidence. [Oracle converter targets](https://docs.oracle.com/en/java/javacard/3.2/jctug/converting-exporting-java-class-files.html) permit a newer toolchain targeting 3.0.5. Freeze imports to the actual exports. |
| Management | SCP03 S16 with authenticated, encrypted commands and responses. Require evidence of the exact channel options and key sizes. No runtime downgrade. | Prove operator-controlled key substitution, app installation/deletion, key rotation and recovery on a sample. Legacy S8 does not qualify. |
| Crypto | On-card P-256 key-pair generation, private keys confined to the applet, ECDSA/SHA-256, ECDH, AES-128/256, AES-CMAC, approved random source, and all primitives of the selected secure channel. | Verify installed providers, key slots, transient use, concurrent object limits, interface access and physical throughput. A coprocessor alone does not supply a Java API. |
| Private RF presentation | Qualified [RFC 9180 Base, Appendix A.3](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3), DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-128-GCM. Require fresh ephemeral key generation on card, HMAC-SHA256, authenticated encryption and tag support. | Prove an approved implementation, library licence, RAM and RF timing on this exact OS. HPKE Base protects the response for the intended recipient. The application still authenticates reader authority and card evidence. No private production RF release without this proof. |
| Capacity | At least 256 KiB Java NVM after OS, mandatory libraries and all factory options including DESFire, before PassBook packages. At least 4 KiB simultaneously usable application transient memory. At least 1 KiB raw commit buffer and 512 B net representative changes. | Signed allocation report and fill tests with active cryptography, full record sets and upgrade staging. Require the larger amount wherever the [application map](#10-programmable-card-specification) needs it. |
| Combined option | Licensed DESFire EV3, target 16 KiB, allow 8 KiB for a separately sized deployment. No Classic mode. | Independently verified [RF routing, key rights and file layout](#13-combined-java-card-and-desfire-credentials). Both memory budgets must hold simultaneously. |
| Factory load | Only approved packages, no demo or auto-selected NDEF, no payment, PIV or FIDO visibility by default. | Signed CAP inventory, AID assignments, security domain privileges and per-interface routing rules from [applet architecture](#09-java-card-packages-and-ownership). |

GP 2.3.1 is a target for a specific deployed OS. The [published GP Card Specification 2.4](https://globalplatform.org/specs-library/card-specification/) removed SCP02. [Amendment D 1.2](https://globalplatform.org/specs-library/secure-channel-protocol-03-amendment-d-v1-2/) distinguishes legacy S8 and S16. “SCP03” by itself cannot settle support for S16 or the required response protections. Prefer a conforming newer implementation when it passes the same interoperability and lifecycle tests.

#### Capacity evidence and its limits

[Proview](https://www.pro-view.com.tw/en/jcop4.5.html) reports 620 KB flash, 12.3 KB RAM and dedicated AES/DES plus Fame3 RSA/ECC hardware on N7122/P71D600. [MoTechno’s NXP.J3R452.DI](https://www.motechno.com/product/j3r452-di/) gives approximately 450 KB **before** optional MIFARE, applets and OS additions. These are different layers. Do not subtract them to infer an OS size, combine them or use either as guaranteed allocatable memory. The RFQ uses KiB (1,024 bytes) even when catalogs use kB or KB ambiguously.

Request the largest individual array, persistent free space, transient reset/deselect pools, object overhead, crypto scratch, garbage collection pauses and transaction log limits for the final load. [Oracle JCSystem](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacard/framework/JCSystem.html) documents why available memory is an upper bound and the transaction buffer also holds metadata. Confirm what the target revision exposes. Measure allocation and modification of the actual object graph, including the next key and a replacement package, through contact and weak-field RF. Failure to fit rejects that load profile. Shrink optional offline grants or choose a larger build before issuing. Never overwrite live state to create upgrade space.

#### Claims that need separate evidence

The [JCOP 4.5 P71 Security Target Lite, rev. 2.9](https://commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/NSCIB-CC-2300127-02-STLite.pdf) is useful for purchase acceptance.

- Pages 3–7 and 13 distinguish variant 1 (UART, T=CL, T1I2C, platform build ID `6D20B6197D635E7C`) from variant 2 (T=CL, T1SPI, `5314F0A7BAE6B138`). Specify variant 1 or its demonstrably equivalent, supported and evaluated successor for the full-size contact interface. Have the bureau check the complete identification tuple. These IDs identify an evaluation example, never an authentication factor.
- The target describes loading, security domains, delegated management, signed load files, SCP03, GP Amendment H upgrades and partial Amendment I. It identifies optional ECC, key generation and PIV secure messaging acceleration. It makes no security claim for MIFARE. Its references include both GP 2.3.0 and 2.3.1. Ask which configuration is delivered.
- [NIST CMVP 4679](https://csrc.nist.gov/projects/cryptographic-module-validation-program/Certificate/4679) covers N7122 A1 with specified IDs, IoT v7.2.22 and SEMS Lite v2.0.2.11 subject to its security policy. Loading our own CAP changes the configuration. Require a separate compliance determination for the finished product, including applets, management, personalization site and operational mode.

### Actual development stock

| Listing inspected | What it supports on paper | Purchasing decision |
| --- | --- | --- |
| [Dangerous Things J3R452 None](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=None) | Dual interface, developer control, Java Card 3.0.5, fixed four-byte non-unique ID, memory/FIDO2/OTP/NDEF preloads. | Sold out at review. Suitable for initial loading, conflict and routing experiments only. |
| [MIFARE Plus variant](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=MIFARE+Plus) | Optional Plus implementation. | Use the Java side for bench experiments. Neither a plain card control nor a DESFire test card. |
| [EV3C variant](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=EV3C) | Developer card with DESFire implementation and Classic mapping enabled. Product copy reports about 30,400 bytes free across the listing. | Prove both key authorities, size and routes. Do not silently “correct” the memory figure to 304,000 B. Even a removable preload needs rights and a recovery method. |
| [Futako J3R452SID](https://www.javacardsdk.com/product/j3r452smartcard/) | Lists INITIALIZED, T=1, SCP02, no MIFARE in standard order. Inquiry only, MOQ five. | Reject stock configuration for production. Obtain separate written SCP03 and MIFARE options. |
| [MoTechno J3R452.DI](https://www.motechno.com/product/j3r452-di/) | Dual, configurable GP, optional DESFire EV3 or Plus EV2. | Candidate for matched engineering samples. Specify the full order tuple, rights and price before selection. |
| [Hitools Access NXP.J3R452.DI](https://www.hitools-access.com/badge-combi-2-a-3-puces--5183/nxp-j3r452-di-124255.html) | Lists 3.0.5, GP 2.3, optional EV3, graduated prices through 500 units. | Ask for an unbundled Java-only sample and separate EV3 price. Confirm domain control, channel and build. |

An initialized sample with supplier-default development access is never production stock. Require a secure personalization bureau, invariant acceptance tests and an independently identified issuer key custodian before release. See [procurement](#35-procurement-and-product-acceptance) and [costs](#36-cost-model).

### Nonprogrammable alternatives

| Tier | Reference silicon | Constraint |
| --- | --- | --- |
| Basic | [NTAG213/215/216](https://www.nxp.com/docs/en/data-sheet/NTAG213_215_216.pdf), Type 2, 144/504/888 bytes of user memory. | A fixed UID needs zero application bytes. Validate actual NDEF size separately. No proof of possession of a secret. |
| TrueTag | [NTAG 424 DNA, NT4H2421Gx](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf), Type 4, 416-byte file system including a 256-byte NDEF file. | Order genuine blanks compatible with the existing AES provisioning and originality checks. Other SUN-capable ICs must qualify independently. |
| DESFire | [EV3 short data sheet, Table 3](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf), 2/4/8/16 kB. Specify the 16 kB MF3D9300DA4/01 module, 17 pF MOA4 reference in a tuned ID-1 card. MF3D8300DA4/00 is the 8 kB fallback. | Antenna and module capacitance must match. Product family diagrams also show EV2 sizes. Do not order 32 kB as a stated EV3 option. Validate [file and key costs](#12-standalone-mifare-desfire) on the delivered variant. |
| Alternative for asymmetric access | [NXP MIFARE DUOX](https://www.nxp.com/products/MIFARE-DUOX) offers ECC, key generation and certificate-based use cases alongside symmetric functions. | Evaluate for public-key validation without field SAM secrets when readers support it. Separate protocol and procurement profile. No assumption of Java Card extensibility, PIV or compatibility with every EV3 operation. |

The existing `src/worker/modules/nfc/systems/registry.ts` registers SUN and UID only. Its adjacent test explicitly treats DESFire as unregistered. A `desfire` result from `ios/PassBookScanner/TagProbe.swift` protects the Basic write path. Procurement acceptance for a DESFire credential requires authenticated application selection end to end.

---

## 09. Java Card packages and ownership

**Decision.** Develop one presentation application with bounded audience slots. Include tightly bounded admission counters where exclusive ticket state is needed. Put monetary debit in a separate purse package and security domain, enabled only for an audited program. Buy a reviewed purse implementation when a partner scheme requires it. License interoperable credentials such as PIV, FIDO2 and transit products from the party maintaining their certifications. Do not install dormant sensitive applications on every card.

### Isolation choices

| Option | Value | Failure mode and cost | Decision |
| --- | --- | --- | --- |
| One general application for everything | Small directory and one selection | A parsing defect, upgrade or deletion affects every key and every purse. Unrelated certifications and release schedules become coupled. | Reject. Keep common presentation and service rights together only. |
| Multiple instances of one package | Shares code. Instance-specific state and selectable names. | Instances in the same package share a Java Card context. Extra AIDs reveal relationships and require reader changes. No independent code upgrade. | Use only for products sharing an owner and risk domain. |
| Per-organization packages | Stronger code boundary, independent policy and rollback | CAP duplication, more installation ceremonies, routing and deletion overhead, finite free space and AID disclosure | Reserve for independent partners requiring control over executable behavior. |
| Functional packages | Independent private keys, operation policies, review and certification | Extra memory, distinct protocols, no implicit consistency across packages | Use presentation and optional purse as separate packages. |
| Shared library or shareable interface | Can reduce duplicate code and support a specific certified interface | Upgrade dependencies, caller checks, wider data visibility, cross-context failure coupling | Link small stateless encoders at build time. No runtime shared state or key service. |
| Native DESFire application | Existing readers, local symmetric trust, fixed file transactions | Smaller capacity, symmetric-key custody and vendor rights. No general card-side policy engine. | Use where native interoperability or bounded latency justifies it. |
| Server or controller | Unlimited business logic, audit and recovery, fleet-wide policy update | Requires a reachable decision service or delegated snapshot | Default for catalog, membership, seat inventory, policy, access decisions, settlement and certificates' public lifecycle. |

[Oracle Java Card 3.0.5 runtime, chapters 6–7 and 11](https://docs.oracle.com/cd/E59935_01/JCCRE.pdf) defines the firewall, active contexts, shareable objects, transactions and deletion. [GlobalPlatform Card Specification 2.3.1](https://globalplatform.org/wp-content/uploads/2018/05/GPC_CardSpecification_v2.3.1_PublicRelease_CC.pdf) governs load files, privileges, Security Domains and content management. A Security Domain controls management. It does not split two applet instances sharing a Java package into separate firewall contexts.

### Proposed contents and AID registry

The values below are hexadecimal **private laboratory identifiers**. The issuer must obtain an appropriate registered identifier and allocate unique proprietary extensions before public deployment. Apply the same registry to reader allow-lists, mobile declarations, issuance manifests and revocation policy. Use full-name matching on logical channel 0 and deny partial-name, default and multiselected access. [Oracle's AID description](https://www.oracle.com/java/technologies/java-card/javacard-applet.html) explains the provider identifier and extension.

| Package and CAP | Lab package / module / instance AID | Domain and owner | Responsibilities |
| --- | --- | --- | --- |
| `mobile.passbook.presentation`, `presentation.cap` | `F050424B0121` / `F050424B0111` / `F050424B0101` | PassBook presentation supplementary Security Domain (SSD) | Audience trust pins, proof keys, issuer-signed credentials, bounded service grants, atomic use and recovery records. No PIN export, document signing or money. |
| `mobile.passbook.purse`, `purse.cap` | `F050424B0122` / `F050424B0112` / `F050424B0102` | Financial program SSD, separate keys and review | One exclusive allocation per installed purse instance, receipts, limits, freeze and return. One program on the baseline configuration. |
| Identity disclosure | Uses presentation with a separate audience key and purpose | Proofing issuer controls claims | Release only an explicitly consented claim. Large evidence and consent UI live outside. |
| Partner package | Partner's assigned AID and independent load file | Contracted SSD or independent native application | Transit, access, PIV or FIDO where qualified. Enforce resource quotas and contact/contactless exposure separately. |

The issuer Security Domain (ISD) and registry stay with the physical card issuer. The management AIDs come from its exact configuration. Restrict registry listing and prohibit unsolicited selection on reset. A reader may see that a generic application exists. Its unauthenticated response contains no tenant list, account ID, key ID, card serial or slot count.

#### Ownership and authorization

- The carrier issuer authorizes the code inventory, certified application versions, quotas and an authenticated owner enrollment session. It can block the card for safety. It cannot impersonate an organization's issuer signature without that organization's key. A malicious card manager can replace code or destroy availability. Issuer independence therefore requires governance, attestation where available, dual control and audit.
- Each organization pins its own issuer update, reader-authority and checkpoint public keys in the applet per audience, with current and successor trust sets. Grant, credential and revocation verification keys go to the issuer service and authorized reader bundles. Retain verification until pending receipts and acknowledgements settle, or re-authorize the same verified prefix under a successor key. Managed changes require a signed issuer instruction for the exact target and current revision. Increment the revision on each change. Replacing a stream also requires a newer generation. Routine consumption advances the stream counter independently. The carrier service brokers transport. It receives no organization signing private key.
- Each audience slot uses its own on-card presentation key, grant reference, rights and revocation generation. Authorize the reader and its requested purpose before exposing any subject-specific data. Admission and identity use different keys. The purse has a different key, trust roots and journal. Possession of a presentation credential confers no purse authority.
- A partner requiring independent executable logic receives an independently reviewed load file, package, SSD, allowed privileges and storage quota. Use GlobalPlatform Delegated Management only on a proven configuration with issuer tokens, receipts and scoped removal. Exclude the ability to reset the card, manage unrelated content, use another application's interfaces or change default selection. Native DESFire delegation is a different mechanism.
- If an organization requires isolation even from the carrier issuer, offer its own independently controlled product or an external operator credential. A common card with an ultimate manager cannot guarantee that property.

### Management lifecycle

1. A contracted bureau verifies the chip and OS build, replaces transport keys in a controlled ceremony, creates the authorized SSDs and loads verified CAPs. Prefer a minimal locked factory load and a signed manifest. Application creation and instance selection are separate privileges.
2. Authenticate privileged management with [SCP03 Amendment D v1.2](https://globalplatform.org/specs-library/secure-channel-protocol-03-amendment-d-v1-2/) S16 with command and response authentication and encryption. Demand supported secure-channel options and test evidence. Production content management never negotiates down. [GP 2.4](https://globalplatform.org/specs-library/card-specification/) is published, but a GP 2.3.x chip does not inherit it.
3. The associated domain validates the secure session for application-specific personalization. The applet checks effective security level, authorized operator, operation ID and issuer instructions even after the channel opens. A normal reader has neither management key nor management path. For phone enrollment, the phone can carry a bounded encrypted conversation initiated by the authorized service.
4. Provision slots through the [application protocol](#10-programmable-card-specification). An installation or activation receipt is tied to card environment, build, version, purpose, issuer and nonce. Generate keys on card. Complete a challenge with the issued public key before activation. Installation logs alone prove no operational capability.
5. Upgrade compatible data through inactive, verified copies and an atomic head switch. For an incompatible CAP, install a separate package/version at a new AID or reissue the carrier. Migrate signed entitlements from the authority, regenerate private keys, and switch after proof. Keep the old reader path only while its issuance generation remains valid.
6. A purse upgrade requires freeze, final counter and receipt settlement, extinguishment of the old allocation and a new grant. Never duplicate a purse for rollback. After cutover retain public verification keys and evidence. Revoke, clear applet data and key objects, check dependent packages and obtain deletion evidence before reclaiming capacity.
7. If management becomes unreachable, expire grants, disable use centrally and replace. A non-exportable private key cannot be recovered by a backup of the CAP or personalization records.

Version the application protocol, CAP build, grant format, credential generation and cryptographic suite independently. Maintain a signed cross-product allow-list per reader version. Unknown combinations are unsupported. Treat a lower signed-but-obsolete policy as stale even if a vendor permits its installation.

---

## 10. Programmable card specification

**Proposed baseline.** Request the [qualified Java Card configuration](#08-card-platforms-and-procurement-baseline) and install [these separate packages](#09-java-card-packages-and-ownership). The application below is a new protocol. ISO selection, GlobalPlatform management and cryptographic envelopes use specified standards. No off-the-shelf Java Card is claimed to implement these commands.

### Persistent allocation

This is a **logical** map of bounded Java objects. It is not a physical flash address map. All counts and overheads are engineering reservations to validate with an instrumented issuer build.

| Area | Bytes | Contents |
| --- | --- | --- |
| Core | 65,536 | 36 KiB presentation CAP, 16 KiB reviewed encoding/crypto support beyond the OS, 4 KiB domain/registry overhead, 4 KiB directory and global configuration, 4 KiB inactive staging and recovery |
| Audience slot | 2,048 | Two 384-byte credential images, two 256-byte public trust sets, two 256-byte opaque key object budgets, 128-byte slot header and 128 bytes of index/VM allowance |
| Offline right | 640 | Two 256-byte issuer-signed images, two 32-byte mutable records, 64 bytes of indexing/VM allowance |
| Exclusive service slot | 2,048 extra | Eight 256-byte unacknowledged receipt entries for one mutating audience, shared across its rights |
| Optional purse | 32,768 | 20 KiB CAP, 4 KiB domain and key objects, 4 KiB allocation, policy and counters, 16 × 256-byte durable receipts |
| Expansion | 65,536 | Free after provisioning, for migration or a separately assessed partner. Do not count it twice. |

Each 256-byte trust set holds three P-256 public points for issuer updates, reader permits and synchronization checkpoints. Reserve 65 + 8 + 4 + 1 bytes per point for point, key ID, epoch and usage, leaving 22 bytes for headers. Store encoded public points and budget transient verification objects separately. The applet verifies the issuer authorization of the exact installed image and the permit or checkpoint under the corresponding role. Readers independently verify credential, grant and revocation signatures against their scoped trust bundles. The management service verifies these before authorizing the image. The purse reserves its own two 256-byte trust sets inside its 4 KiB policy area and follows the same rotation rules. A separate signing certificate chain and FIDO store are **excluded**. If a partner needs 48 KiB plus a retained 64 KiB upgrade reserve, obtain more net memory or reduce the issued footprint. Measure the complete key object, including provider overhead beyond the scalar.

| Allocation profile | Audiences / rights / service journals | Purse | Occupied / with expansion |
| --- | --- | --- | --- |
| Small | 4 / 8 / 1 | No | 79 / 143 KiB |
| Medium | 12 / 32 / 4 | Yes | 148 / 212 KiB |
| Large | 24 / 48 / 8 | Yes | 190 / 254 KiB |
| Excess demand | 32 / 96 / 12 | Yes | 244 / 308 KiB. Does not fit a 256 KiB guarantee. |

Provision a bounded pool for the chosen class. Avoid frequent on-card allocation, compaction or reliance on garbage collection. Index by authenticated issuer, mode and audience, then right ID. Store offsets in separate bounded arrays to stay within the target VM's array/index limits. Equalize missing-audience errors and restrict lookup attempts. Catalog and closed historical rights remain server-side. At capacity, report which optional grants could be removed, settle or transfer exclusive units first and obtain user approval. Offer an online-only reference, second carrier or larger approved class. Never silently evict an active, unsynchronized or mandated credential.

#### Layout inside the pool

| Structure | Proposed fields, byte offsets inclusive |
| --- | --- |
| 128-byte slot | 0 format, 1 lifecycle, 2 active image, 3 flags, 4–19 organization, 20–35 audience, 36–51 credential ID, 52–67 handle, 68–71 generation, 72–75 trust epoch, 76–79 minimum policy, 80–83 state counter, 84–87 acknowledged counter, 88–89 directory start, 90–91 entry count, 92 mode, 93 active key, 94–95 certificate length, 96–127 image digest |
| 32-byte right state | 0–15 right ID, 16–19 grant generation, 20–23 remaining units, 24–27 last slot counter, 28 active image, 29 status, 30–31 signed length |
| 256-byte journal entry | 0 version, 1 operation, 2–3 payload length, 4–7 generation, 8–11 counter, 12–27 transaction ID, 28–59 effect digest, 60–183 canonical receipt payload and zero padding, 184–199 merchant or operator, 200–215 reader, 216–247 consent digest, 248–251 reserved, 252–255 format flags. Re-sign from committed bytes on recovery. |
| 128-byte purse head inside its allocation area | 0 version, 1 state, 2–4 currency, 5–7 reserved, 8–23 allocation, 24–39 merchant program, 40–43 generation, 44–47 ceiling, 48–51 remaining, 52–55 counter, 56–59 acknowledged, 60–63 per-debit cap, 64–95 policy digest, 96–127 last effect digest |

All fixed integers are unsigned big-endian here, with the smaller financial cap specified in [card data formats](#11-card-data-formats-and-interoperability-vectors). Reserved bits are zero. A grant's signature authorizes its initial state. Subsequent mutable state is confined to the applet and tied to the grant generation. A signed upload acknowledgement can advance a contiguous high-water mark but can never increase remaining units.

Target 4,096 application-usable transient bytes for a single selected applet. Reserve 1,536 for input, 1,536 for response, 512 for transcript and parser bookkeeping, and 512 for local work. Require additional vendor space for APDU buffers, key objects, stack, signature verification, HPKE and SCP03. Measure these simultaneously. If cryptographic working memory consumes the 4 KiB, increase the required memory. Use transient deselect-cleared data, invalidate on any failed authentication or reselection, and reject concurrent logical channels. No durable write for a normal presentation.

### Short-APDU transport

The base profile uses contact T=1 and contactless T=CL. A command uses a single short `Lc` and optional `Le=00` for up to 256 response bytes. No ISO chaining, extended APDU or Type 4 NDEF dependency. The applet must loop over incoming APDU chunks. See [Oracle's APDU guidance](https://docs.oracle.com/cd/E59935_01/prognotes/apdu_parsing_with_the_javacard.framework.apdu_class.htm).

| CLA INS | Meaning | Body and result before secure messaging |
| --- | --- | --- |
| `00 A4` | SELECT | P1 04, P2 0C, full AID. Success is 9000. Qualification includes OS preselection and FCI-returning variants. |
| `80 10` | BEGIN | P1/P2 zero. Body `minMajor,maxMajor,suiteMask,flags`, four bytes. Result `major,minor,suite,maxChunk,maxTotalBE16,cardNonce[16]`. No card-specific identifier. |
| `80 20` | OPEN / PRESENT | Framed `open` authenticates the reader and purpose. Return sealed presentation to its ephemeral key. This command never mutates a right. |
| `80 22` | CONSUME | Presentation application only. Framed encrypted signed service effect with expected generation and counter. Return sealed signed receipt. |
| `80 24` | DEBIT | Purse only. Same outer grammar, one currency and allocation. Persist before reporting success. |
| `80 26` | STATUS | Authenticated recovery request for a transaction. Return the previous signed receipt, authenticated absence or an indeterminate retired history result. |
| `80 28` | ACK | An encrypted issuer-signed acknowledgement of a contiguous range. Clear eligible journal entries lazily. |
| `80 2A` | READ RECEIPT | Encrypted issuer recovery by stream and counter, one effect per response. |
| `80 2C` | RIGHTS | One encrypted, signed `query` in a verified presentation or consumption session. Return the encrypted `selectionBody` with proof of the requested set. No effect or counter increment. |
| `80 30` | NEXT | P1 zero, P2 next response fragment number, no body and `Le=00`. Return exactly that fragment. |
| `80 32` | CANCEL | P1/P2 zero, no data. Destroy transient state. Cannot reverse a committed operation. |
| `80 40 / 42` | GENERATE / INSTALL | Logical application commands under authenticated management. Generate an inactive key and return its public point and proof. Install an issuer-approved credential or grant image. |
| `80 44 / 46` | ACTIVATE / DISABLE | Commit a verified staged image by operation ID or stop an audience. A separate freeze of a purse must return its final state. |
| `80 48 / 4A` | RETIRE / READ JOB | Erase a disabled, settled slot or return authenticated management status and image digest. |
| `80 4C / 4E` | ALLOCATE / FREEZE | Purse only under management. Install a new exclusively reserved allocation into an empty settled purse, or freeze it and prove final counters and remaining amount. No general-purpose credit command. An issuer-signed cancellation on the exact target advances the persistent allocation generation floor, invalidates pending sessions and returns signed proof. If already active, FREEZE and reconcile first. |

For management, CLA is the logical value before the approved GP wrapper applies its secure-messaging bits. The associated Security Domain must expose authenticated security level and authorization to the selected applet on this OS. Card Manager LOAD, INSTALL, SELECTABLE, PUT KEY and DELETE are GlobalPlatform operations outside these instructions. The device never synthesizes them from web content.

**Framing.** Commands other than SELECT, BEGIN, NEXT and CANCEL have `P1` FIRST 0x80 and LAST 0x40, other bits zero. `P2` is the zero-based fragment index. Data is `totalBE16 || offsetBE16 || fragment`. Both sizes and offsets count logical payload bytes. Maximum 192 fragment bytes, 1,536 total, eight fragments. Use full 192-byte fragments except the final one. `Lc` includes the four-byte header. Authenticate the full object before acting. Intermediate success returns empty 9000. The final command returns the first framed reply with the same length and offset fields plus 9000. NEXT retrieves successive response chunks until the exact total. No interleaving or resumption at an unverified offset. Unknown CLA, version, order, offset, extra data, too-small transport or missing final bytes cancel assembly. If secure messaging reduces capacity below this profile, do not claim support.

**Negotiation example.** Private presentation instance, version 1 only, suite bit 0, no optional flags. The sample nonce is a fixture. Output begins with the chosen major, minor, suite 1, chunk length 192 and maximum 0x0600.

```text
C 00 A4 04 0C 06 F0 50 42 4B 01 01
R 90 00
C 80 10 00 00 04 01 01 01 00 00
R 01 00 01 C0 06 00 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 90 00
C 80 20 80 00 C4 02 9E 00 00 [192 bytes] 00
R 90 00
C 80 20 00 01 C4 02 9E 00 C0 [192 bytes] 00
R 90 00
C 80 20 00 02 C4 02 9E 01 80 [192 bytes] 00
R 90 00
C 80 20 40 03 62 02 9E 02 40 [94 bytes] 00
R 02 BF 00 00 [192 bytes] 90 00
C 80 30 00 01 00
R 02 BF 00 C0 [192 bytes] 90 00
```

Two more NEXT calls at indices 02 and 03 finish this 703-byte example response, the last returning 127 data bytes plus frame and status. Nine exchanges total. With one-byte masks and small counters, four-byte unsigned time values, a six-byte AID and an empty list of requested right IDs, the signed reader permit occupies 338 bytes, the signed request 325. Outer framing inside OPEN adds seven, totaling 670. The matching response uses 338 + 275 + 9 bytes of encoded plaintext and 81 bytes of HPKE overhead. These are synthetic encoding lengths. `9000` on a fragment is transport success only. Before emitting an approval verify the complete object and decision.

| Status | Application handling |
| --- | --- |
| `6700`, `6A86`, `6A80` | Wrong length, parameter or encoding. Drop partial data. |
| `6982` | Missing or invalid security state, unknown audience or forbidden role. No distinguishing subject probe. |
| `6985` | Stale version, incompatible intent, authority or use condition. Refresh the authorized state. |
| `6A82`, `6D00`, `6E00` | Application absent at SELECT, instruction unsupported or class unsupported. Only a qualified clean absence at discovery permits another permitted route. |
| `6A84` | Provisioning space or journal exhausted. Synchronize or reprovision. No overwrite. |
| `6581`, `6F00`, lost response | Memory failure, unexpected execution or transport uncertainty. After possible write, reconcile by transaction ID. No weaker retry. |

### Session and update rules

```mermaid
stateDiagram-v2
  [*] --> Selected
  Selected --> Challenged: BEGIN
  Challenged --> Authenticated: reader permit and signed request
  Authenticated --> Presented: sealed card proof
  Presented --> Rights: optional sealed choice
  Rights --> [*]: read only
  Rights --> Committed: consume bound rights
  Presented --> Committed: authorized purse debit
  Presented --> Recovered: status lookup
  Committed --> Recovered: receipt
  Recovered --> [*]
  Presented --> [*]: read only
  Challenged --> [*]: failure or RF loss
  Committed --> [*]: RF loss preserves journal
```

The reader service validates the signed intent before BEGIN. It signs an OPEN request for the intended operation. A presentation-only session cannot debit. The card validates the issuer permit, audience, operator key, transcript, operation bit, minimum epochs, fresh challenge and one active session. The authorized verifier validates issuer credentials, expiry, denial list, signed proof, right set, exact request digest and response freshness. A passive card cannot establish wall time without an independently trusted time source. It checks generation floors and hard limits. The operator owns the residual risk from an authorized but stale reader. Private disclosures and high-risk writes require live verification or approved controller time and policy enforcement.

A debit or consume session may issue only one matching mutation. CONSUME requires a verified RIGHTS exchange for the exact target set in this session. Bind the instruction to the retained selection, counter and generations. The card never accepts a different target even when both are valid. Bind the authoritative intent's approved service semantics to that mutation through the reader's signed instruction. For a changed choice, obtain fresh authority and proof. STATUS uses a fresh request with `op=3` and a signed encrypted `[1,requestDigest,originalTransactionId,effectDigest]`. Check the same audience and recovery privilege. Return the signed original receipt if retained. Otherwise return a fresh signed status `[1,requestDigest,transactionId,generation,currentCounter,acknowledgedCounter,code]` with code 0 for provable absence in complete retained history or 1 for indeterminate. Anything beyond that history requires server reconciliation. A caller with no original transaction ID needs an issuer-assisted recovery.

**Synchronization (op 5).** The issuer authorizes a recovery station for one audience and stream. All requests are signed, encrypted and bound to `requestDigest`. Use READ RECEIPT `[1,requestDigest,streamId,generation,counter]`. A zero selector returns signed bounds `[1,requestDigest,streamId,generation,acknowledged,current]`. For a retained positive counter return a sealed signed `[1,requestDigest,streamId,generation,counter,bstr(signedReceipt),merchantOrOperatorId,readerId,consentDigest]`. Reconstruct the effect using the previous counter, verify the stored effect digest and investigate any missing approval or delivery record. A gap within retained bounds stops the stream. A retired counter requires the server journal. At import the issuer signs the reusable checkpoint `[1,streamId,generation,throughCounter,authorityId]` with its dedicated synchronization key. On a later tap the authorized station signs `[1,requestDigest,bstr(signedCheckpoint)]` and seals that ACK to the fresh card key. The card checks both signatures and the session binding, advances only the matching stream and returns fresh signed bounds. An identical checkpoint is idempotent. A terminal without synchronization authority can carry the checkpoint to an authorized station only. Require the correct authority, a monotonic range no greater than committed and a fully posted prefix. A disconnected reader cannot invent an acknowledgment. Receipt retrieval does not itself remove anything.

DISABLE freezes a service slot before reassignment. FREEZE stops a purse. Both preserve authorized status and synchronization and return a signed statement of job, stream, generation, last and acknowledged counters, journal digest and frozen state digest. Obtain signed pages of final right IDs and counts using READ JOB with a page number and the same digest, or the single frozen purse balance. Recompute the complete digest before releasing a residual. Only RETIRE after settlement can remove these records. No repeated DISABLE or FREEZE can change the result.

### Management transactions

The selected applet accepts management messages only in an authorized protected session with its own domain. The credential issuer signs the command as a Sign1 using the issuer update role. The carrier service authorizes the exact job and target through the domain. Authenticate the complete response using the domain channel, including its response MAC. The service signs a durable statement of the verified response for the issuer. Do not represent this service statement as an on-card signature. Require an independent fresh challenge to the new on-card key before activation. The following [CBOR](#11-card-data-formats-and-interoperability-vectors) arrays are the inner wire profile.

```text
manage = [1, ins, jobId, operationId, environmentRef, audienceId,
          expectedRevision, expectedGeneration, newGeneration, body]
managed = [1, ins, jobId, operationId, environmentRef, audienceId,
           revision, generation, state, observedDigest, result]
```

INS uses the byte value shown in hexadecimal below. Use 16-byte IDs and unsigned 32-bit generations and revisions. The broker resolves a random per-audience `environmentRef` to the commissioned target and applet instance. Check it against the authorized physical target on every reconnect. A different issuer gets a different reference. States are 0 vacant, 1 staged, 2 active, 3 frozen, 4 retired. A staged successor does not change the current image's eligibility. Report both active and pending versions on status. For image operations `observedDigest` is SHA-256 of the exact stored image bytes. For all other steps hash the CBOR result bytes. An empty result is `[]`. A standalone signed result is a byte string containing the entire tagged Sign1 object.

| INS | Command body | Result and conditions |
| --- | --- | --- |
| `40` | `[bank,role,-9,challenge]` | Choose inactive bank 0 or 1. Role 1 presentation or 3 purse. Return `[point,bstr(proof)]` with the new key's Sign1 over `[1,jobId,operationId,environmentRef,audienceId,newGeneration,challenge,point]`. The 16-byte challenge is fresh. No private key material leaves. |
| `42` | `[kind,index,bstr(image)]` | Stage and read back one verified image. Kind 0 trust, 1 signed credential, 2 signed right. Index is the target slot or right pool index, u16. Return `[kind,index,length]` and the hash of the exact image bytes. Validate issuer, purpose, audience, key binding and bounds. |
| `44` | `[kind,index,imageDigest,expectedCounter]` | Check the staged digest, active counter and target again. Activate only the identified image. For a credential bind its bank using the signed public point. Return `[kind,index,activeBank]`. |
| `46`, `4E` | `[streamId,reason]` | Freeze service or purse. Use a u16 program reason. Return the on-card Sign1 over `[1,jobId,operationId,streamId,generation,last,acknowledged,journalDigest,stateDigest]`. |
| `48` | `[streamId,stateDigest,closureId]` | Retire only after the issuer attests settlement and all local counters are acknowledged. Block use first. Report retired after verified erasure. Keep the revision and generation floor. |
| `4A` | `[priorOperationId,page]` | Page 0 returns `[lastOperationId,lastRequestDigest,activeDigest,pendingDigest,pendingGeneration,pages]`. Use empty byte strings for absent images. Positive pages return signed frozen inventory as described below. Never consume a revision. |
| `4C` | `[0,allocationId,programId,currency,ceiling,debitCap,policyDigest,authorityId]` | The signed command is the allocation grant. The online HSM enforces issue and session expiry. Expiry alone never releases the reserve. Only a settled, empty purse with a matching staged credential and strictly newer generation can install it. Atomically start the new stream, remaining = ceiling, counter = 0. Return the signed initial purse state. |
| `4C` | `[1,allocationId,authorityId]` | Cancel undelivered grant. If the target is empty and generation has not been installed, raise the persistent floor through that generation and return signed `[1,jobId,allocationId,authorityId,floor]`. An installed allocation requires FREEZE. |

**Trust bootstrap.** INSTALL the initial issuer trust set into a vacant reserved slot under the card issuer's authenticated domain. Its manifest binds the approved organization, audience, mode, physical target, trust digest and issuer key fingerprint to this holder's authorization. The service independently validates the issuer and signed job against its enrollment record. The applet checks the initial update signature against that authorized pin. A self-selected key is insufficient. For rotation the old update key authorizes the new set and the issuer proves control of the new key before activation. Losing the old key requires the separately governed recovery or replacement process. The 256-byte trust image uses version, mode, organization ID and policy floor in its first 22 bytes, then the three fixed point, selector, epoch and role tuples in update, reader, checkpoint order with role values 1–3.

**Freshness.** Serialize management per application instance. Each managed slot has a private revision in its index. It increments with every accepted mutating step for that slot and survives slot reuse. READ JOB never discloses the activity of other slots. A repeated last operation ID with the identical payload digest returns the recorded outcome without advancing. Different bytes under the same ID, an old revision or a mismatched target fail. Recover unknown results by READ JOB against the same target and the issuer's [step history](#33-records-constraints-and-transaction-boundaries). Do not authorize the next mutating step before preserving the previous proof. The recovery area holds the most recent transition until durably acknowledged by the managing service. Reserve two 1,024-byte banks for the request digest, descriptor and bounded result, up to eight 128-byte frozen service summaries and 1,024 bytes for control and staging. The excess-demand example could hold only eight concurrent closures, so it would need to close the others sequentially or add storage. The purse keeps its own summaries. Recover older completed operations from the issuer journal. Use an inactive buffer and atomically switch a descriptor of at most 64 bytes, including the revision. Include the descriptor in the atomicity tests. Exhaustion stops writes. For staging, the active generation stays unchanged. `newGeneration` names the intended successor. Use the current generation for an in-place operation. A new exclusive right in the same generation needs a fresh never-used ID and reserved units. Keep exhausted records until stream closure. A replacement cannot reinitialize a live counter.

**Closure.** Freeze the net state and journal bounds before signing. Hash the ordered concatenation of retained fixed-width journal entries at that instant. Keep this digest through synchronization. For a service, sort `[rightId,remaining]` pairs by right ID. Partition into pages of 16, with a shorter final page when needed. Hash the deterministic CBOR array of those page arrays, streaming the hash across the entire inventory. For no rights use an empty array. Return individual pages in a Sign1 over `[1,jobId,streamId,generation,stateDigest,page,pages,pairs]`. For a purse hash the frozen `purseState` from the [presentation grammar](#11-card-data-formats-and-interoperability-vectors) and return that original state as a single signed page. The closure digest is immutable even after further ACKs. Check all pages, including an authenticated zero page count for an empty inventory, and require a matching digest before releasing an allocation.

**Closure vector.** For `i` from 0 to 16 inclusive, encode `i` as a 16-byte big-endian synthetic right ID and set remaining to `4294967295 − i`. Pages of 16 and 1 pairs give a 394-byte outer array and SHA-256 `3fac162c8bdc03c9254bb72550bbd8b812fa99b5aa2d2f592459404bf85ec1ad`. This checks serialization at a page boundary.

**Allocation example.** A reserved empty purse at revision 40, settled generation 2, already has a commissioned trust set. GENERATE the new key under a unique operation ID, preserving generation 2 and advancing revision to 41. Prove possession. INSTALL a kind 1 credential for generation 3, now at revision 42. Against revision 42 send ALLOCATE for generation 3, currency `USD`, ceiling 3,000 and per-sale cap 1,500. This instruction activates that staged credential and its balance together at revision 43. No separate ACTIVATE can make it spendable. After a lost reply, READ JOB at the same target must show the accepted operation and digest or prove that the earlier revision remains. A new card or a changed allocation is never the recovery path for that attempt.

### Atomicity and tears

- Generate and verify a replacement key and stage images in inactive space. Update a small directory pointer and generation inside one Java Card transaction. Losing power during staging leaves the live image unchanged. Never use a non-atomic copy to overwrite live state.
- Validate the input and all expected counters, check journal space and reserve output buffers before `JCSystem.beginTransaction`. Update the counter, one head or up to two right states and one journal entry. The largest planned mutation is 128 + 64 + 256 = 448 logical bytes before transaction metadata. Require 512 net bytes on this operation and a measured raw buffer of at least 1 KiB. Fail a device that cannot meet the test using its actual objects.
- Make `commitTransaction` the linearization point. Before it, a tear restores the previous state. After it, the receipt payload exists even if signing or transmission failed. Regenerate evidence from committed fields using the same retained key. A repeat of an identical effect returns the same semantic result. Counter mismatch or changed body never executes. If the original receipt has been acknowledged and evicted, the authoritative journal supplies it.
- Never persist a session key or a prepared debit that can later be replayed out of context. Stop on a full ring, an exhausted counter, unsupported algorithm or inconsistent head. Do not rotate away a key backing unsettled receipts. See [Oracle runtime chapters 7 and 9](https://docs.oracle.com/cd/E59935_01/JCCRE.pdf) for transaction and optional algorithm behavior.

The proposed P-256 profile requires proof of an approved implementation on this exact card, including point validation, transient key generation, AES-GCM, HMAC/HKDF and adequate randomness. API presence is insufficient. Measure power, memory and write endurance with the production package mix. No experimental software fallback may weaken confidentiality.

---

## 11. Card data formats and interoperability vectors

**Proposed protocol, major version 1.** The application messages are PassBook-specific. Use maintained implementations of the named cryptographic standards. None of these bytes identifies a registered payment, government or transit application. [Java Card](#10-programmable-card-specification) defines transport. [DESFire](#12-standalone-mifare-desfire) uses protected native files in place of these APDUs.

### Encoding rules

Use [RFC 8949 §4.2.1](https://www.rfc-editor.org/rfc/rfc8949.html#section-4.2.1) core deterministic CBOR. Use definite lengths, shortest integer encodings, sorted map keys, no duplicates, no indefinite items, floats or trailing data. Permit only tag 18 at the specified COSE boundary. Limit nested data to eight levels, maps to 24 pairs, arrays to 32 entries and protocol messages to 1,536 bytes. Check bounds before allocation and signing. Parse embedded signed objects as separate bounded items. Reject unknown critical versions and wrong arities.

- `id` is a 16-byte byte string, UUIDv7 network byte order for database identifiers, random bytes for wire handles and challenges. `digest` is 32 bytes of SHA-256. `point` is a validated uncompressed P-256 public point (65 bytes). `u32` is 0 through 4,294,967,295. A counter never wraps. Use fixed fields in big-endian order unless a native protocol states otherwise.
- API dates use Unix milliseconds. CWT validity uses integer NumericDate **seconds**, start inclusive and expiry exclusive. Round expiry down and start up when narrowing a millisecond authorization. Reject empty windows. `mode` is 0 test or 1 live. A test key cannot verify a live object.
- Amounts are nonnegative, integer minor units, 0 through 2,147,483,647 on card. A debit requires a positive amount no greater than the allocation's remaining amount. Currency is an uppercase three-letter ISO 4217 code. Nonmonetary products have an issuer-defined unit in their own namespace. No direct conversion or overdraft.
- A monetary debit and a service consumption have separate schema discriminators. No endpoint accepts arbitrary data to sign. Unknown fields in fixed version-1 arrays fail. Future extensions require a negotiated version.

Why these formats? Fixed file offsets fit DESFire and make memory costs predictable. CBOR arrays and the limited CWT map keep Java messages compact, independently parseable and extensible by version. JSON is appropriate at the HTTP boundary, but its text encodings and number handling are awkward on card. ASN.1 DER remains appropriate for X.509 and CMS. ISO 7816 BER-TLV stays at application selection and standard protocol boundaries.

### Authentication objects

Use tagged [COSE_Sign1, RFC 9052 §§4.2, 4.4](https://www.rfc-editor.org/rfc/rfc9052.html#section-4.2) over the exact encoded payload. For this profile the protected map is `{1:-9,4:kid}` where `kid` is an eight-byte opaque selector, the unprotected map is empty, external AAD is a zero-length byte string and the signature is 64 bytes `r || s`. [RFC 9864 §2.1](https://www.rfc-editor.org/rfc/rfc9864.html#section-2.1) assigns ESP256, P-256 with SHA-256. Require fully specified support. Convert a platform's DER signature only through a tested standard encoding library. Scope key lookup by issuer, mode, use and version, treating `kid` alone as untrusted. Retain old verification keys through the evidence retention horizon.

Issuer certificates for card slots and reader permits are signed [CWT claims sets](https://www.rfc-editor.org/rfc/rfc8392.html), without an additional CWT tag. Use [RFC 8747](https://www.rfc-editor.org/rfc/rfc8747.html) to bind exactly one proof-of-possession key. [IANA's private range](https://www.iana.org/assignments/cwt) accommodates the negative labels below. A relying party must explicitly support this profile.

| Label | Type and meaning |
| --- | --- |
| 1, 3 | Issuer and audience, each a lowercase canonical UUID text string. Resolve them only under the configured federation. |
| 4, 5, 6 | Expiration, not-before and issue time as unsigned seconds. |
| 7 | `cti`, a fresh 16-byte credential or permit ID. Never a person or carrier number. |
| 8 | `{1:{1:2,-1:1,-2:x,-3:y}}`, a COSE EC2 public key for P-256 with two 32-byte coordinates. |
| −65537 | `[1,kind,mode,generation,policyFloor]`. Kind 1 presentation, 2 reader permit, 3 purse. |
| −65538 | `[scopeId,purposeMask,permissionMask]`. Scope is an opaque audience-specific credential handle or registered reader ID. |
| −65539 | `[organizationId,keyEpoch]`. The organization ID is binary. Key epoch selects the authorized trust version. |

For a credential or permit require all labels and an encoded size at most 384 bytes. Use distinct issuing keys for readers, grant credentials and purses. A permit cannot serve as a card certificate. `purposeMask` uses bits 0–6 for admission, access, service value, transit, purchase, identity and enrollment. `permissionMask` bits 0–4 are present, consume a right, debit, recover and synchronize. Refuse other bits and disallowed combinations. Privileged administration additionally requires the management channel. No load or key change follows from a reader permit.

An issuer-signed offline right is a separate Sign1 payload `[1, rightId, credentialCti, audienceId, resourceId, actionCode, class, units, validFrom, validTo, generation, policyVersion, authorityId, flags]`. IDs are binary. The class values 0–4 represent unlimited, single, counted, seat and claim. `units=0` is valid only for unlimited or a claim. `flags` bits 0, 1 and 2 mark exclusive state, permitted re-entry and user confirmation. Use a separate right for each seat. `resourceId` points into a verified policy manifest, never an unrestricted query. Require a maximum of 256 bytes including signature. Claims authorize only the single named fact. The initial signed units can decrease through local state. Replaying a signed initial grant can never replenish them.

### Session and operation binding

The following arrays describe the wire grammar. `bstr(object)` means the deterministic bytes of that object inside a byte string. The outer API intent also includes event, currency, any fare terms, selection, approvals and constraints. Sign or verify the whole intent in the authorized service. Derive the radio request from it, with a fresh unpredictable challenge and no account information.

```text
readerRequest = [1, op, transactionId, organizationId, mode, audienceId,
  readerId, purpose, actionCode, policyVersion, challenge, cardNonce,
  expiresAtSeconds, intentDigest, readerEphemeralPoint, selectedAID,
  publicResourceId, []]
open = [bstr(readerPermit), bstr(readerSignedRequest)]
presentation = [1, transactionId, requestDigest, cardNonce, credentialCti,
  generation, stateCounter, cardEphemeralPoint, grantsDigest]
presentationBody = [bstr(credential), bstr(cardSignedPresentation),
  [], remainingCounts]
query = [1, requestDigest, requestedRightIds]
selection = [1, requestDigest, queryDigest, credentialCti, generation,
  stateCounter, grantsDigest]
selectionBody = [bstr(cardSignedSelection), [bstr(signedRight), ...], remainingCounts]
effect = [1, op, transactionId, allocationOrRightId, generation,
  expectedCounter, amount, unit, merchantOrOperatorId]
receipt = [1, op, transactionId, allocationOrRightId, generation,
  newCounter, amount, remaining, unit, effectDigest]
```

Use purpose ordinals 0–6 in the same order as the mask. `actionCode` is a policy-local unsigned 16-bit mapping of the existing string action ID. Application operations are 1 present, 2 consume, 3 status, 4 debit and 5 issuer synchronization. The last requires a synchronize permit, an enrollment purpose, the same audience and the pinned issuer role. A service unit is a u16 product code. A monetary unit is the currency code. `selectedAID` is binary. `intentDigest` hashes the exact authenticated intent payload, excluding its signature. `requestDigest` hashes the exact reader request payload. `grantsDigest` covers the encoded pair `[grants,remainingCounts]`, in signed-right ID order with matching u32 counts. The public resource ID names only a shared context such as an event. Use an audience-defined public service ID for a private resource. Never send a seat, holder-specific claim, stable personal right ID or allocation reference in OPEN. The final array is reserved and must be empty. A kind-1 presentation returns a handle proof with empty grant and count arrays.

After verifying it, an authorized reader may send one **sealed** RIGHTS query signed with the same reader key. Request one or two sorted, distinct 16-byte IDs. The card verifies audience, permitted purpose, operation, action and the authorized resource mapping before any disclosure. No wildcard enumeration. Return a sealed selection body. `queryDigest` is SHA-256 of the exact deterministic query payload. Compare this digest, the request digest, credential, generation and unchanged counter with the verified session. Require exactly the requested set and a matching grants digest. A different choice or second query needs a fresh session. Disconnected readers resolve the handle in a signed, complete local index. Where privacy rules prohibit that index, obtain the scoped right reference from the consenting holder’s client or authorize online. The reader may keep the same RF hold for the query. For larger searches use the verifier's complete signed index, or an explicit narrowly scoped request. Absence from a two-grant response cannot justify fallback.

For a kind-3 purse, return no service grants. Replace `remainingCounts` with `[1,allocationId,programId,generation,counter,currency,ceiling,remaining,debitCap,policyDigest,acknowledgedCounter]`. The signed `grantsDigest` now covers `[[],purseState]`. Check the redundant counter and generation against the presentation. Only a debit permit for that program or an authorized recovery or synchronization permit can read this state. All responses remain sealed. A disabled purse can present only for recovery or management.

**Stream identity.** Service counters belong to `(credentialCti,slotGeneration)`, shared across all its mutable rights. Exclusive right generations must match that slot generation. Do not install an older or duplicate live image to refill a right. Version ordinary renewals separately. Settle and close before replacing a mutable generation. A purse uses `(allocationId,generation)` and a single currency. Check the original requested generation and expected counter, then advance by one. A two-ticket consumption produces one counter and receipt with two child effects. Initial counter zero is a signed provisioning fact. Acknowledgement never resets it.

**Confidential responses.** Require a vetted [RFC 9180 HPKE](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3) implementation in Base mode, suite `0x0010 / 0x0001 / 0x0001` (DHKEM P-256 with HKDF-SHA256, HKDF-SHA256, AES-128-GCM). Use one single-shot seal per message, recipient key from the authenticated peer request or presentation and a new encapsulation each time. Wire data is `enc[65] || ciphertextWithTag`. `info` is the ASCII string `passbook.mobile/credential/1`. HPKE associated data is deterministic CBOR `[requestDigest,selectedAID,op,direction]` with direction 0 to card or 1 to reader. Validate the inner signatures and transcript even when decryption succeeds. Base mode by itself supplies no sender authentication.

The initial open contains only public reader and service information, digests and per-operation values. Use a unique unpredictable challenge and an independently randomized field in any otherwise guessable intent before hashing. Do not send the underlying private intent in clear. Encrypt subsequent commands to the ephemeral card key from the verified proof. Encrypt receipts to the reader's authenticated ephemeral key. If an operation returns data, use `[1,requestDigest,bstr(signedReceipt)]` with a signed receipt or an appropriately typed status response. The protected receipt is deliberately reusable for recovery. Verify its semantic transaction fields and a fresh card proof before attributing a recovery to this encounter. Erase session keys on loss. Do not store plaintext in the page or in diagnostics. Require a protocol and implementation review before issuing keys. If the chosen product lacks this implementation, block this profile or qualify a separately specified standard secure channel.

**Mutation authorization.** Only inside an authenticated session accept a signed array `[1,requestDigest,bstr(effect),consentDigest]` from the authorized reader. The consent digest names the trusted approval record or a signed, pre-agreed express policy. A terminal signature does not prove a human saw the amount. Debit policy additionally requires an approved terminal and consent evidence, as specified in [stored value](#24-stored-value-allocations-and-settlement). For two service units tied to different rights, allow only a same-authority consume variant with a two-element, sorted array of right IDs in the target field, amount 2, and the corresponding two remaining counts in the receipt. The card uses a single counter for the audience, checks both and commits both or neither.

`effectDigest` is SHA-256 of the canonical effect bytes. A different challenge or a recovery reader can establish another session for the same effect. The same transaction ID with a changed semantic effect is a conflict. A receipt is keyed by allocation or credential, generation and monotonic counter as well as by transaction ID. Never deduplicate by signature bytes.

### Synthetic debit vector

This independent fixture uses a USD purse with an initial authorized ceiling of 3,600 minor units and six preceding debits of 100. It has 3,000 remaining and counter 6. The ceiling here differs from the illustrative 3,000 starting program cap. Debit 1,250 at merchant ending `03`, allocation ending `02`, generation 3. Counter becomes 7, remaining 1,750. All identifiers and keys are synthetic. Concatenate hex lines without whitespace. This vector tests serialization and verification of the *inner* receipt, without RF framing, HPKE or a production trust anchor.

```text
effect, 63 bytes
89010450019d656720207123800000000000000150019d656720207123800000
000000000203061904e26355534450019d6567202071238000000000000003
SHA-256(effect)
e33c31b1268bfee18513707bb4e8787ddc183c9b114bf06b6a71be67cf98328e
receipt payload, 83 bytes
8a010450019d656720207123800000000000000150019d656720207123800000
000000000203071904e21906d6635553445820e33c31b1268bfee18513707bb4
e8787ddc183c9b114bf06b6a71be67cf98328e
public point, 65 bytes
04a4c1cf74ebd4eb06ba2d93184df0904f8736a814d9282577679171a4aa5815
a099643c68e571ced3c42bb63e69f38a5fd7a30f749340d86338696062ed4f1f
f6
tagged COSE_Sign1, 168 bytes
d2844da2012804480001020304050607a058538a010450019d65672020712380
0000000000000150019d656720207123800000000000000203071904e21906d6
635553445820e33c31b1268bfee18513707bb4e8787ddc183c9b114bf06b6a71
be67cf98328e584092a248051e6b2a911d75751ce001ba1dacd7d9432b0a028e
8d4c1c742be12f702f6308d8e49e9046676325d976377caabc237b8e3334373a
4e1f71388104a1c2
```

Reconstruct `Sig_structure` as `["Signature1",h'a2012804480001020304050607',h'',bstr(receipt)]`. The resulting 112 bytes are verified under the point above. Expect a one-bit change to the payload to fail verification. A second valid signature for the same effect can differ and must not cause a second posting. Use the HPKE RFC's Appendix A.3 known-answer vectors separately. No card compatibility follows from a software encoding check.

---

## 12. Standalone MIFARE DESFire

**Decision.** Specify a genuine Type A DESFire EV3 16 kB PICC, AES-only applications, protected random identifier mode and an issuer-controlled management path. Accept 8 kB for a smaller contracted allocation. Prefer it for existing DESFire estates, lockers, transit products and managed terminals. It works without Java Card. It can protect data, authenticate a reader and maintain transaction state. It cannot execute a custom eligibility engine, show consent, authenticate a human, sign arbitrary documents or synchronize a ledger by itself.

### Established capabilities

NXP's [short data sheet, §§2, 3, 6–10](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf) describes 2, 4, 8 and 16 kB, ISO 14443-4, native and ISO-wrapped commands, applications limited by memory, 32 files per application, six file types, up to 14 keys per application, rolling key sets, multiple access conditions, transaction MAC, anti-tear support, a timer and proximity check. Memory, application count and the cost of creating files must be measured on the exact configuration. [AN12752](https://www.nxp.com/docs/en/application-note/AN12752.pdf) compares generations and command support. EV1 has a 28-application limit and lacks the EV2 generation of delegated management, multiple access rights and transaction MAC. EV2 can be a contracted compatibility profile. Require EV3 for new stock to qualify timer behavior, management and the current product lifecycle. Check a successor against the same fixtures.

These are **vendor capabilities**. The following allocations, layouts, restrictions and workflows are **PassBook proposals**. Full access-condition encodings, command cryptograms, key-set activation, transaction timer behavior, Transaction MAC input and DAM procedures require the licensed functional specification and vendor conformance material for that exact release. Do not treat a public short data sheet or another product's vectors as that material.

### Application and key plan

- Commission the PICC under a bureau HSM. Change transport keys and all enabled inherited defaults, require authenticated creation and deletion, restrict directory/configuration operations to authorized roles and disable unneeded legacy modes, external delegation and unrelated public NDEF applications. Enable random ID where the entire ecosystem can cope. Confirm any persistent RF identifiers with the supplier. Block issuance on inconsistent settings.
- Allocate one application per independent issuer and trust domain. A second mutable product gets another application or uses the venue authority. A constrained issuer may share a PassBook-operated application only by agreeing to one key custodian, privacy boundary and revocation policy. Never issue one organization's key to another.
- Reserve native 24-bit AIDs centrally within the program and check partner conflicts. Lab issuer A uses `0x504201`, serialized `01 42 50` for the native command, ISO DF ID `4201`, optional ISO DF name `F050424B0201`. B and C use trailing `02` and `03` respectively in the human-readable AID and DF name, DF IDs `4202` and `4203`. Allocate production names and identifiers with the scheme operator. PICC selection `000000` is for management only. No enumeration during service.
- Use EV2 secure messaging with AES-128 keys and `AuthenticateEV2First`. Use `AuthenticateEV2NonFirst` only where the command sequence preserves the necessary authenticated context. Require full protected traffic for data and application writes. Follow the specified protection for selection, authentication, transaction controls and special files. Fail the session on status, context or response authentication mismatch.
- With a random RF ID, start with an application-specific discovery key K1 available only inside authorized SAMs or an HSM. Read a protected random 16-byte per-application seed from file 00. Derive the unique role key inside the secure module using [AN10922 AES diversification](https://www.nxp.com/docs/en/application-note/AN10922.pdf) with separate roots per tenant, mode, application, role and generation. The seed is public to that discovery group, unique across issuers and insufficient to derive any key alone. Never derive the discovery key from information that itself requires the key to read. A shared discovery group can track participants in its application. Bound it geographically or by program, restrict its functions and plan rekey on compromise.

| Slot | Authority | Provisioning rule |
| --- | --- | --- |
| PICC master | Bureau inventory and application allocation | Unique per carrier, HSM only. Resolve under controlled inventory custody, outside a field reader. |
| K0 | Application key and configuration administration | Issuer HSM, diversified and recoverable under dual control |
| K1 | Open the protected seed file only | Discovery group, no right to terms or value |
| K2 | Inspect scoped facts | Read-only verifier. Do not grant a Value file right just to display a balance. |
| K3 | Issue, renew, disable, checkpoint | Issuer service, no routine terminal access |
| K4 | Consume a unit and append evidence | Restricted terminal SAM role, provision separately from inspection |
| K5 | Load and reconcile units | Issuer-controlled authenticated terminal or HSM. Separate authorization for every load. |
| TMAC | Verify committed transaction evidence | Dedicated per-application transaction MAC key, backend custody. Separate from the file's access settings. |

Stage new role roots and version identifiers in a second supported key set, distribute verifier support before activating the set, verify with both old and new readers, then retire the old generation. Check supported number and size of sets per build, up to 16 in the EV2/EV3 family. Account for version wrap in the backend epoch. For a lost K1 or a role with no safe transition, deny the affected generation and re-personalize at a station. Never leave an unversioned fallback.

[AN12113 §§3.1–3.3](https://www.nxp.com/docs/en/application-note/AN12113.pdf) describes multiple access conditions and OTA constraints. [SAM AV3](https://www.nxp.com/docs/en/data-sheet/MF4SAM3X_S.pdf) is the preferred local crypto boundary. A SAM does not automatically limit the business commands an authenticated host can request. Qualify host binding, allowed operations, counters and audit, or restrict terminals to supervised low-value use. An ordinary disconnected phone without a qualified key boundary cannot serve as an EV3 verifier.

### Native file profile 1

All numbers below are hex file IDs. Provision only files 00–02 for read-only access. For a mutable product add 03–05 and 07. File 06 is optional. Use native file numbers after application selection. No general ISO read aliases. C denotes the change-settings role, always K0. Deny unused rights. “Read” and “write” in this table are required effective privileges. The issuer must compile and test the actual multiple access-condition sets.

| File | Type and logical size | Required access and behavior |
| --- | --- | --- |
| 00 | Standard, 16 B seed | Full. K1 read, issuer initialization then write disabled. Standard writes take effect immediately, so keep outside mutable transactions. |
| 01 | Backup, 64 B current header | Full. K2/K3/K4/K5 read, K3 write. Update with 02 in one commit. |
| 02 | Backup, `48 × N` B rights directory | Full. Same as 01. Only the first `count` records are active. Clear removed records. |
| 03 | Value, signed 32-bit native units | Full. Min 0, max 10 for rental example, initial 10. LimitedCredit and any free GetValue disabled. K4 GetValue/Debit, K5 administrative credit. Never give the inspector an implicit debit right. |
| 04 | Backup, 32 B last mutable action | Full. K3/K4/K5 read, K4 and K5 update for permitted transactions. |
| 05 | Linear records, 8 × 64 B | Full. K3/K4/K5 read, K4/K5 append, issuer checkpoint and clear under controlled re-authentication. Refuse when full. |
| 06 | Cyclic records, 4 × 32 B | Optional protected convenience history of file 04. Old records can wrap. Never proof of unposted value. |
| 07 | Transaction MAC, native size and settings | MACed transaction protocol. Require authenticated counter and MAC evidence at commit, authorized verification and reader identity binding where supported. Require vendor-specified file access configuration. |

**Release condition.** Compile the Value rights using the documented Debit-only-with-GetValue combination for K4 and the credit-capable read/write right for K5. Some rights imply multiple commands. Prove the complete truth table on production silicon, including credit, limited credit, clearing, record updates, backup writes and changing access rights. If append cannot be separated from clear/update at native level, require that policy inside an independently controlled secure terminal. If a terminal could erase required evidence or create units outside policy, disable offline mutable use there. DESFire does not enforce the relationship between a debit, a reason, a record and a commercial sale. Restrict this design to service units with a named loss owner. A financial or partner transit product requires its own assessed scheme.

**Record layout.** Application bytes below are network order. Native command parameters including AID, offset, length and Value operands follow NXP serialization. Use unsigned fields unless specified, raw 16-byte UUIDs for examples, Unix seconds with exclusive end, zero reserved bits and rejection of unknown major versions, lengths or effects.

| File and offsets | Representation |
| --- | --- |
| 01 | 0 version u8, 1 state u8 (1 active, 2 suspended), 2 flags u16 (bit 0 mutable), 4 generation u32, 8 scoped credential 16, 24 audience 16, 40 start u32, 44 end u32, 48 policy version u32, 52 count u16, 54 reserved u16, 56 reserved 8 |
| 02 per slot | 0 right 16, 16 resource 16, 32 start u32, 36 end u32, 40 generation u32, 44 product u16, 46 action u8 (1 verify, 2 consume), 47 flags u8 (bit 0 points to 03). At most one right points to 03. |
| 04 and 06 | 0 transaction 16, 16 effect sequence u32, 20 generation u32, 24 resulting units u32, 28 product u16, 30 action u8, 31 reserved u8 |
| 05 per record | 0 transaction 16, 16 credential 16, 32 generation u32, 36 effect sequence u32, 40 units u32, 44 resulting units u32, 48 reader time u32, 52 product u16, 54 action u8 (2 consume, 3 load), 55 reserved u8, 56 operator-scoped reader handle 8 |

Effect sequence counts this product's changes, independent of the chip transaction counter. Never wrap. The handle maps to an authenticated device in the signed reader journal. It does not replace the vendor's CommitReaderID parameter.

Synthetic file 01, one file 02 slot and a file 05 record, respectively. The dates run from 1 January to 1 February 2027 UTC. Product 12 consumes one unit, leaving nine at effect sequence seven. This is a record encoding fixture without any purported NXP cryptogram.

```text
0101000100000003019d6567202071238000000000000002019d65672020712380000000000000046b36ec806b5fcb000000001b000100000000000000000000
019d6567202071238000000000000005019d65672020712380000000000000066b36ec806b5fcb0000000003000c0201
019d6567202071238000000000000007019d6567202071238000000000000002000000030000000700000001000000096b36ee10000c02001112131415161718
```

### Native transaction

1. Pin the route, select and authenticate. On a qualified standalone card one wrapped native selection is `90 5A 00 00 03 01 42 50 00` with expected `91 00`. Success establishes routing only. For a [combined card](#13-combined-java-card-and-desfire-credentials), use its qualified recipe. Reauthenticate after reset or reselection. A continuation frame belongs only to the current exchange.
2. Read the header and needed rights under secure messaging. Check scope, generation, policy, issuer status, time and deny list. For read-only access the controller records its own decision. Consider a vendor-qualified proximity check plus transaction timer on high-risk paths. Neither proves user presence or a wall-clock date.
3. For a consumption, verify K4 permissions, journal the specific intent durably, read the value, recent action and uncheckpointed records. A matching transaction returns its original result. Conflicting content freezes the case. Verify the signed expected generation and pre-sequence. Require a free record and sufficient units. Only one active terminal exchange per card.
4. Stage Debit (`DC`), WriteData on 04, WriteRecord (`8B`) on 05 and optional 06. Bind the reader using CommitReaderID (`C8`) when the configured TMAC policy requires it, then CommitTransaction (`C7`) requesting the configured evidence. Use the vendor's required order and secure messaging. AbortTransaction (`A7`) on known pre-commit failure while still connected. Treat an uncertain final response as pending.
5. Verify the protected commit response, persist resulting units, counter, MAC, reader identity proof and the exact canonical command inputs needed for issuer verification. A backend HSM checks the transaction MAC and counter continuity on upload. The [DESFire Light example](https://www.nxp.com/docs/en/application-note/AN12343.pdf) illustrates the concept only. Obtain actual vectors for EV3. Never synthesize a missing prior MAC from the most recent one.
6. On loss, authenticate again and consult the original journal, current value, 04, 05 and last accessible transaction evidence. A matching committed record prevents another debit. Release service only if the required evidence level is met. If a later commit superseded the recoverable proof, hold for reconciliation. Absence alone after a clear or generation change proves nothing. Retry only if the same pre-state and a proved abort are established. Otherwise stop. A K5 load follows the same durable protocol, with a separately funded authorization.
7. Clear the linear log only at an issuer checkpoint that has verified all records, terminal journals and counter gaps through a high-water mark. Fence the application against concurrent use, verify the final balance, retain 04 and advance the checkpoint in a guarded maintenance transaction. A lost checkpoint response calls for authenticated read-back. Preserve the closed generation for duplicate detection.

The native anti-tear mechanism protects participating files within the documented commit boundary. EV3 also describes access across two native applications. PassBook confines each effect to one application. It makes no cross-environment or external inventory guarantee. See [offline handling](#20-offline-authority-and-reconciliation).

### Space, management and end of life

These byte budgets are planning estimates. Obtain an actual free-space report before provisioning. Allow 512 per application for metadata and key sets, 16 for the seed, reserve twice the backup payload, and reserve 512 globally. A read-only application costs `656 + 96N`. A mutable one adds 64 for backed 04, 1,024 for a conservative double allowance for 05 and 128 for Value/TMAC internals. Total `1,872 + 96N` excluding 06. Optional 06 adds a budgeted 256. The vendor can allocate space differently.

| Load | Calculation including global reserve | Decision |
| --- | --- | --- |
| Small, one access application, 2 rights | 512 + 848 = 1,360 | 2 kB only after measurement. No mutable product assumed. |
| Medium, two read-only and one mutable, 4 rights each | 512 + 2 × 1,040 + 2,256 = 4,848 | Qualify on 8 kB |
| Large, four read-only and two mutable, 8 rights each | 512 + 4 × 1,424 + 2 × 2,640 = 11,488 | Qualify on 16 kB |
| Excess, six mutable with 8 rights each | 512 + 6 × 2,640 = 16,352 | Reject on 16 kB. Require at least 15% nominal spare after measured setup. |

Use actual FreeMemory and repeat after full journal, rekey, deletion and recreation. Reject incompatible quotas before granting rights. For independent partners use issuer-authorized DAM slots with a named operator, allocated AID, quota, lifecycle and exit agreement. Require the supplier's DAM key transition procedure, issuer control of creation authorization, tested resize/reuse and deletion, and no unapproved factory management path. Without those rights pre-create the application at the bureau. Revoke a partner through its own controller, invalidate its generation, settle unposted units, then remove that application under an authorized maintenance job. Never format a shared card to remove one tenant.

---

## 13. Combined Java Card and DESFire credentials

**Recommendation.** Order a single secure controller exposing both a PassBook Java Card application and a separately licensed DESFire EV3 implementation over the same Type A RF interface. Require contact access for Java Card administration. Use DESFire for the access or transit operators that need it. Treat each application as a separate authority. The carrier shares a physical lifetime, radio, power budget and issuance record. Same-chip integration does not establish a shared API, memory mapping, trust domain or atomic commit.

### What is actually sold

Evidence reviewed 26 December 2026. A product page documents a configuration offered by its vendor. PassBook has no acceptance result or licence for these products.

| Construction | Example and evidence | Implication |
| --- | --- | --- |
| One controller, contact and contactless | [J3R452.DI](https://www.motechno.com/product/j3r452-di/) offers the two interfaces independently of its MIFARE options. | “Dual interface” describes transports. A Java-only card may already be dual interface. |
| Two independent ICs, one body | [NEVEN 14216](https://www.neven7.eu/p/j3r452-desfire-ev3-8k-dual-chip-smart-card) lists a contact Java chip plus a contactless EV3 8K, out of stock. Its “JCOP3” and 72 KB description conflicts with other J3R452 listings. | Evidence of a proposed construction only. A phone sees just the RF chip. Reject two independent active 13.56 MHz inlays for ordinary taps due to collision, antenna coupling and ambiguous selection. |
| Licensed implementation on one controller | [Cryptnox EV3 16K White PVC](https://shop.cryptnox.com/product/cryptnox-fido2-piv-smart-card-mifare-ev3-16k-white-pvc/) specifies one P71D600, JCOP 4.5, FIDO2, PIV, separate PIV management domain, DESFire EV3 16 KB and SCP03. Its earlier P71D321 edition uses EV2 4 KB. | Closest finished card for interoperability comparison. PIV administration conveys no right to install another CAP. [Cryptnox explicitly limits FIPS claims](https://cryptnox.com/cryptnox-piv-card-technical-specifications/). NFC signing and VCI require [independent evidence](#28-piv-over-nfc-and-the-virtual-contact-interface). |
| Token implementation | [Swissbit iShield Key 2 Pro MIFARE](https://www.swissbit.com/data/iShield_Key2/Data_sheet_iShield-Key-2-Series.pdf), p. 5, combines PIV-compatible, FIDO2, OTP and EV3. `PK2000IA0000E-2002-1BB-SBB` is the single pack, `-SBT` the tray. [NXP documents the one-chip integration](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION). | USB-A and NFC token. Useful reference for coexistence. No evidence of customer applet installation or a contact card interface. |
| Integrated access badge | Gallagher lists [C297486](https://products.security.gallagher.com/security/us/en_US/products/access-control-hardware/credentials/multi-technology/p/C297486) and [C297487](https://products.security.gallagher.com/security/global/en/products/access-control-hardware/credentials/multi-technology/p/C297487) with JCOP 4.5, EV3 8K and FIDO2.1. C297487 explicitly offers contact login too. | Candidate within an authorized Gallagher deployment. Obtain application allocation and key rights through the operator. |
| Issuer-specific government implementation | France’s [CPS4 health professional card](https://esante.gouv.fr/ens/offre/socle-technique-cps/caracteristiques-cps4) separates contact identity functions from contactless access. Its [version register, p. 4](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0016_Note_Identification_version_v1_3_cp.pdf) identifies JCOP 4.5 and DESFire EV3c v1.1 for R4V3/R4V4. | Real deployment with constrained interface routing. It demonstrates why both applets being installed is insufficient. |
| Multiple independent execution environments | [GlobalPlatform managing entity specification](https://globalplatform.org/wp-content/uploads/2018/06/GPC_ManagingEntity_v1.0_PublicRelease.pdf) describes managing multiple contactless card emulation environments. The JCOP [security target](https://commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/NSCIB-CC-2300127-02-STLite.pdf) separately describes optional Secure Box. | Separate silicon, a native compartment, an OS applet and a GP domain are different isolation mechanisms. No evidence the proposed ID-1 card contains two independently controlled secure controllers. |

**EV3C qualification.** The [J3R452 EV3C development listing](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=EV3C) advertises DESFire with Classic compatibility enabled. [NXP support’s EV3/EV3C comparison](https://community.nxp.com/t5/Multi-Source-Translation-Content/2433573-en-US/ta-p/2433899) describes 2/4/8 KB plus Classic compatibility for EV3C ICs, compared with up to 16 KB for EV3. Do not transpose standalone limits, rights or certification to a licensed JCOP implementation. Specify plain EV3 at 16 KiB as the production target. An 8 KiB EV3C configuration is admissible only with Classic disabled, proven routing and passing the same required operation set.

### Can the Java application call DESFire?

Sometimes, on specified platforms. A historical [NXP J3D081_M59_DF / M61_DF security target, p. 12](https://www.commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/0860b_pdf.pdf) explicitly describes configurable DESFire access through Java Card APIs alongside execution and data separation. [MIFARE4Mobile](https://www.nxp.com/design/design-center/software/rfid-developer-resources/mifare4mobile%3AMIFARE4MOBILE) lists specific mobile secure elements and UICCs certified for MIFARE Java Card API versions 2.1 and 2.2. These interfaces have real precedents.

The P71 security target mentions optional MIFARE APIs without making MIFARE security claims. Neither that document nor a Java Card shareable interface grants a third-party applet access to files, key slots or commit machinery. Require the exact library, export file, API access-control policy, developer licence, affected certification boundary, failure semantics and a reproducible test on the proposed mask. Without them there is no such dependency. Even with an approved API, allow at most a purpose-bound provisioning check after separate review. Do not bridge roots, export keys or rely on a transaction spanning environments.

### Routing contract

Three namespaces must remain distinct. [ISO/IEC 14443-4](https://www.iso.org/standard/73599.html) transports the exchange. [ISO/IEC 7816-4](https://www.iso.org/standard/77180.html) and [GlobalPlatform selection](https://globalplatform.org/wp-content/uploads/2018/05/GPC_CardSpecification_v2.3.1_PublicRelease_CC.pdf) govern ISO application selection. DESFire has its own native application namespace. None authenticates the card merely by selecting an application.

| Target | Lab example | Route |
| --- | --- | --- |
| Java Card instance | Presentation `F050424B0101`, purse `F050424B0102` | Full ISO SELECT by name. Only the signed purchase intent may target the purse in a spending flow. |
| DESFire engine on a combined card | Manufacturer-provided route, if needed | May be an explicit OS applet AID, first-command dispatch or default application. Pin the qualified recipe per lot, OS, reader and transport. |
| DESFire tenant application | ISO DF name `F050424B0201` or native AID `0x504201` (wire `01 42 50`) | Use direct ISO selection only where routed. Otherwise select the engine then the native application. Confirm its expected key and protected record. |

Names above are private synthetic examples. Allocate production names through the relevant registrar and issuer. Never assume that the tenant DF name itself dispatches through the Java Card OS.

**Two documented counterexamples.** In the [public CPS4 DESFire specification, §§3.6.1–3.6.5](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0010_desfire_v02_cp.pdf), the platform may dispatch an initial DESFire command implicitly. An earlier failed ISO SELECT consumes that opportunity. Explicit engine selection on channel 0 can recover. Simultaneous selection on a second channel is restricted. In [Cryptnox CLI 1.3 troubleshooting](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html), DESFire defaults at connection, a prior Java selection can require a fresh presentation, and ISO SELECT after native commands may depend on the presence of Le. Both findings concern specific products. A PC/SC reconnect alone is insufficient unless the reader proves it resets the field as needed.

| Qualification fixture | Required behavior |
| --- | --- |
| Cold Type A RF, first command under reader control | Select only the prescribed environment and tenant. Validate the full transcript and authenticated response before service. |
| Phone has selected NDEF or tried an absent AID | Use an explicit qualified reselect on channel 0. Otherwise request field removal and start a new session with the correct initial filter. Repeating the same obstructing OS probe is unsupported. |
| Java → DESFire, DESFire → Java, success and absent-name variants | Record separately whether reselect works without reset. Test both SELECT encodings, interface changes and power loss. Fresh authentication on every route. |
| Multiple cards, reader contention, ambiguous status or RF loss | Halt. Never try a UID path. Query only the original operation’s status after any possible write. |
| Legacy terminal issues native DESFire first | Contract and test the exact first frame, selection, secure messaging, transaction timing and receipt verification with its owner. Otherwise provision an operator-issued standalone card. |

The operational rule is **one environment per action**. A staff door can target DESFire while public skating uses Java presentation. The door never waits for Java. An enrollment station may use separate contact and RF passes, with reacquisition, if it can prove custody of the same carrier. A phone cannot compensate for an OS that never exposes a required route. See [reader policy](#14-one-scan-across-five-credential-profiles).

#### Representative route decisions

This alternate rink has existing DESFire staff doors. The [main worked example](#07-select-a-right-before-executing-an-action) instead commissions Java A-staff. All commands here are synthetic selectors. The authenticated exchanges follow the linked specifications. A successful SELECT is only a routing result.

| Rink context | Example first command with reader control | Next decision |
| --- | --- | --- |
| Public skating | `00 A4 04 0C 06 F0 50 42 4B 01 01` | After selection, use the [Java presentation protocol](#10-programmable-card-specification) under rink entry policy. Resolve the season membership independently of the employee credential. |
| Staff entrance | `00 A4 04 0C 06 F0 50 42 4B 02 01` only on a qualified direct-DF route | Run [EV3 authentication and protected reads](#12-standalone-mifare-desfire) for the staff application. Where only the engine route works, use the qualified engine selector and native AID instead. The protected controller decides access. |
| Authorized concession purse purchase | `00 A4 04 0C 06 F0 50 42 4B 01 02` | The purse verifies purchase authority and consumes only its assigned allocation. Recover a lost response on this same application and generation. Never charge a linked account as an automatic retry. |

### Issuance and binding

Maintain a signed, restricted issuer manifest with each lot and a verified per-carrier completion record. This synthetic excerpt shows an enrolled card. The factory record identifies environments and omits the credential references. An environment may hold many credentials. Keep subsequent issuer-specific credential attestations separate from the immutable lot record. A production envelope also authenticates the schema, component hashes, issuer, mode, lot, time, policy revision and all component receipts.

```json
{
  "carrierId": "019b76da-ac00-7000-8200-000000000001",
  "mode": "test",
  "manifestVersion": 3,
  "lotId": "019b76da-ac00-7000-8200-000000000002",
  "routeProfile": "lab-explicit-v1",
  "components": [
    {
      "system": "java",
      "environmentId": "019b76da-ac00-7000-8200-000000000007",
      "aid": "F050424B0101",
      "credentialId": "019b76da-ac00-7000-8200-000000000003",
      "keyRef": "test-java-17",
      "generation": 1,
      "receiptId": "019b76da-ac00-7000-8200-000000000004"
    },
    {
      "system": "desfire",
      "environmentId": "019b76da-ac00-7000-8200-000000000008",
      "nativeAid": "504201",
      "dfName": "F050424B0201",
      "credentialId": "019b76da-ac00-7000-8200-000000000005",
      "keyRef": "test-door-03",
      "generation": 2,
      "receiptId": "019b76da-ac00-7000-8200-000000000006"
    }
  ]
}
```

1. A bureau-controlled fixture isolates one card through the whole job. Match supplier-signed component association to inventory and verify each component independently. Prefer attested binding to the same die if the supplier offers a verifiable mechanism. A UID match, similar timing or two successful taps cannot prove a common die. Without attestation, record manufacturing custody as the basis of association.
2. Establish issuer GP keys in an HSM and separately personalize the DESFire PICC and issuer application keys. Verify Java challenge responses from generated keys and authenticated DESFire file read-back. Use separate job steps, nonces and receipts. A reset during a key change requires privileged status reconciliation before further writes.
3. The broker maps each verified component to the same restricted carrier and different issuer-specific credentials. Confine the evidence that joins them to the issuer. Put neither carrier ID nor another issuer’s alias on public RF paths. Treat fixed UIDs on partner stock as residual cross-reader correlation requiring explicit acceptance.
4. Activate the components in a guarded backend batch after the required proofs arrive. Deliver offline grants or controller enrollment only after activation. Ship no usable offline rights on blank or partially commissioned stock. Customer enrollment can claim an already bound carrier through an authorized component. It cannot add an unrelated second card as another component.

Map the private carrier to `carriers`, independently versioned components to `carrier_environments`, then issued keys and audiences to `credentials` and `credential_bindings` as described in the [domain model](#04-ownership-and-domain-model). Reject a completion receipt for another lot, job, generation, mode or reader. If the authority commits while the station loses its acknowledgment, retrieve the signed result for that job. A second activation must return the same result without creating another assignment.

### Isolation, recovery and space

| Event | Decision and recovery |
| --- | --- |
| One provisioning step committed, next unknown | Keep inventory quarantined. Verify completed steps by authenticated read-back and receipt, resume only the missing step. On association mismatch revoke both and return to the bureau. |
| One side revoked, expired, full or unavailable | Reject its operations. Another independently authorized service may continue. No transparent migration of a grant, ticket or offline allocation. Rotate Java keys through its issuer domain and DESFire keys via its own key sets and authorized PICC/application procedures. |
| Card reported lost or common controller compromised | Suspend the carrier and all descendants in one control-plane decision. Fan out idempotent per-component disable and deny-list updates. Track each controller’s acknowledgment and offline exposure through expiry. Remote revocation cannot erase an absent card. |
| Application or OS change | Update components separately under maintenance status. Re-test the initial route and free space of both after either change. On failed verification quarantine, preserve outstanding monetary exposure and reissue under new generations. |
| Disconnected operation | Java can verify a scoped presentation against a cached grant. DESFire needs a locally authorized verifier with appropriate key custody. Each can work independently within policy. Never issue the same mutable offline right to both. Reconcile each receipt in its own domain. |

Program to two **measured** ceilings. Require 262,144 B Java NVM after all platform options and an independently usable DESFire allocation with nominal 16,384 B (8,192 B minimum on an explicitly restricted profile). Proprietary implementation overhead, directory entries, keys, backup copies and journal space consume real resources. Verify [Java](#10-programmable-card-specification) and [DESFire](#12-standalone-mifare-desfire) high-water cases simultaneously with the second environment full and after deletion, rotation and update. No borrowing across ceilings. If a tenant cannot fit, keep its service online, offer another medium or decline its offline enrollment. Protect already issued services.

| Sizing case | Java including expansion | Native including global reserve | Combined order |
| --- | ---: | ---: | --- |
| Small | 143 KiB | 1,360 B | Use Java only unless an operator requires a native application. |
| Medium | 212 KiB | 4,848 B | Both fit the proposed 256 + 8 KiB budgets on paper. Test the real native metadata cost. |
| Large | 254 KiB | 11,488 B | Require 16 KiB native. Only 2 KiB Java margin beyond the expansion reserve. |

If the factory cannot deliver the full combined configuration, prefer a qualified Java card plus a separate operator EV3 credential. An 8 KiB combined profile may serve the smaller native layout. A split contact-only Java chip with RF-only EV3 cannot preserve phone presentation of both environments.

---

## 14. One scan across five credential profiles

**Decision.** The operator chooses a task. A paired scanner derives the acceptable credentials from that task, the venue and the authority available. Prefer the built-in reader. Alternate readers share the same transaction and the same decision rules. A dual card presents one application per action.

One experience can cover all five profiles. One RF presentation is conditional. A door with the right application, a local decision and no holder interaction can finish in one hold. An OS that preselects an incompatible application, customer choice, verification after programming or recovery after a lost write can require a guided retap. No operator selects a protocol.

### Existing path and integration points

Paths below are relative to `src/`. The supplied checkout is `06cb6d6fc1`. The fetched main comparison is `0cea716cf5`. Both have the following path except where noted.

| Boundary | Inspected source | Proposed change |
| --- | --- | --- |
| Native scanner | `web/scan/input/native-reader.ts` (`connectNativeReader`), `platform/native-runtime.ts` (`createNativeRuntime` relative to the scan app), `input/native-reader-schemas.ts` (`Scan`) | Negotiate a feature on wire v2. Add a distinct result parser. Legacy `nfc-tag` narrows to UID, random flag, technology and NDEF, losing richer chip or error information. Never squeeze an authenticated presentation into that shape. |
| External reader | `web/scan/input/native-readers.ts` (`createNativeReaders`) exposes `ReaderSlot` to `input/reader/reader-source.ts` (`createReaderSource`). `read-tag.ts` reads ATR and `FF CA`, then Type 2 or Type 4 as applicable and always closes the card. | Dispatch at card arrival **before** `readTag`. Keep the existing adapter for legacy reads only. Move secure protocol execution inside the native reader or service. |
| Browser | `web/scan/input/web-nfc-source.ts` (`createWebNfcSource`) reads a serial and first usable URL or text. `input/reader/keyboard-tag.ts` has the wedge rule. | Keep [Web NFC](https://developer.chrome.com/docs/capabilities/nfc) for NDEF on supporting browsers. A wedge conveys text only. Neither can host the smart-card protocols. |
| Ownership | `web/scan/platform/reader-runtime.ts` (`createReaderRuntime`) supplies role defaults and `settings: null` to the keyboard rule. `shared/contracts/nfc-reader.ts` (`readerMayRead`) requires an enabled, staff-menu-pinned reader at a kiosk. | Wire through actual settings and epoch. In main, `worker/modules/scan/device-reader.ts` exposes `nfcReaderSettingsOf` and `nfcReaderStatusOf`, migration `0535_scan_nfc_reader.sql` adds `scanning_devices.nfc_reader` and `reader_epoch`. Status is telemetry. Enforce permission independently. |
| Input and display | `web/scan/input/claim.ts` (`createInputClaims`), `input/bus.ts` (`createBus`), `input/normalize.ts` (`normalizeRead`, `tagSignature`), `input/types.ts`, `machine/types.ts`, `machine/commands-wire.ts` on main | Preserve badge ownership, barcode, camera, QR, bundle and manual paths. Add a mutually exclusive credential result. Route the final outcome through the same reducer. A completed action must never become another `read` that triggers `act` again. |
| API | `shared/contracts/scan.ts` on the supplied checkout, `shared/contracts/scan-act.ts` on main (`ScanInputSchema`). `worker/modules/scan/guard.ts`, `authority-checks.ts`, `resolve.ts`, `act.ts`, `act-claim.ts`. | Use [the proposed contracts](#34-api-bridge-and-event-contracts) to resolve proof to a scoped binding. Reuse the current resolver, action and authority machinery for pass actions. Keep payment and purse posting with their own authority. |
| Programming | `shared/contracts/{reader-bridge,tag-program-bridge,nfc-tag-writes}.ts`, `web/scan/input/tag-write/`. Main adds `web/scan/platform/native-key-bridge*.ts` and `web/scan/tag-job/caps.ts`. | Preserve allow-lists and verification of the server-issued hold. Enrollment has an exclusive job and reader lease. A normal scan cannot arm a write job. |

The scanner is the paired principal. The reader is the RF or contact endpoint acting for that principal. A `ReaderState` id such as `r-1234abcd` is a local display handle. Use a separate registered reader key and certificate for the reader service, bound to its scanner, site and allowed ports. A USB serial, Bluetooth address, attachment or ATR proves no authority.

The current external source watches every permitted slot in parallel. Its reconnect rule suppresses a repeated UID for 2,000 ms. Keep parallel arrival detection, then award **one** lease before issuing any application commands. If multiple slots can win, bind the signed intent to the winning `readerId` before proof. A pre-issued intent for reader A is invalid on B. If a specific reader is named in advance, leave other slots unarmed for that action.

Keep `shared/contracts/scan-device.ts`'s five legacy NFC format names and limit. Unknown enum entries can cause `web/scan/platform/native-capabilities.ts:setNativeCapabilities` to discard the snapshot. Advertise the new feature separately and request a versioned capability record only after negotiation. In main, `shared/contracts/reader-bridge.ts:transportAllows` permits Basic writes through built-in, USB or native Bluetooth. Both program and factory keying allow only built-in or USB. Neither rule proves that a particular shell implements the transport.

### Proposed interface and authority

Add `src/shared/contracts/credential-bridge.ts` alongside the current reader contracts. Coordinate the schema, feature budget, native operation inventories, locked-device policy and shared fixtures with the scanner contracts owner. Both parties must opt into `physicalCredentialsV1` in `hello` and `ready`. Main's `web/scan/platform/page-bridge.ts` (`connectPageBridge`) owns handover. A change of owner cancels a pending capture and leaves an uncertain commit recoverable by its original ID. The feature limit in `shared/contracts/native-shell.ts` rose from 16 to 32 between these revisions. A missing feature means unavailable.

```ts
// Proposed semantic interface. The native host owns the physical connection.
interface CredentialReader {
  capabilities(): Promise<ReaderCapabilities>
  beginCredential(request: {
    transactionId: string
    signedIntent: string
  }): Promise<CredentialResult>
  cancelCredential(transactionId: string): Promise<void>
}

interface ReaderCapabilities {
  readerId: string
  transport: 'builtin' | 'usb' | 'bluetooth' | 'pcsc' | 'embedded'
  profiles: ('basic' | 'sun' | 'java' | 'desfire')[]
  maxCommandBytes: number
  maxResponseBytes: number
  canDetectRemoval: boolean
  canResetField: boolean
  trustedTime: boolean
  secureModule: boolean
  journalReady: boolean
  firmwareProfile: string
}

interface CredentialResult {
  transactionId: string
  state: 'approved' | 'refused' | 'choice' | 'pending' | 'cancelled'
  reason?: string
  receiptId?: string
}
```

The bridge uses ops `beginCredential`, `cancelCredential` and event `credentialResult`. The event is a display projection. The host verifies the authority's result and retains its evidence. The page can retrieve authorized choice details by transaction ID. It cannot supply a recipient URL, APDU, AID, key, PIN, amount override or arbitrary digest. A status read never initiates a new action. A `choice` or `pending` response settles that bridge call only. Resume through a signed continuation or a status refresh. The page must ignore stale projections after a terminal outcome.

1. The cloud or delegated venue issues a signed `CredentialIntent`. For a disconnected device the signed policy must explicitly delegate minting to that enrolled device. Require `transactionId`, `orgId`, `mode`, `audienceId`, `readerId`, `purpose`, `actionId`, `policyVersion`, `challenge`, `intentSalt` and `expiresAt`. Keep the salt private. Apply the [complete intent schema](#34-api-bridge-and-event-contracts) for each origin. Bind the scanner/session, applicable event, zone, direction, resource, quantity, merchant, amount and currency. Reject changed fields, reuse with a different request, stale grants and Test/Live mismatch.
2. Intersect signed policy with measured capabilities and the local allow-list. Specify allowed profiles, exact application order, minimum evidence per operation, permitted legacy classes, terminal identity, consent, freshness, write permission, route per qualified card OS and allowed decision authority. Obtain an up-to-date signed time anchor where required. A software capability report can remove an option. It cannot elevate one.
3. Acquire a single lease for the transaction across the built-in reader and allowed external slots. Competing card or barcode callbacks cannot create another transaction. Use a separate transaction per staffed lane. With multiple candidates already present at arbitration, clear the field and re-arm. Isolate the scanner from programming, badge sign-in and the [signing client](#27-personal-signing-and-service-authentication).
4. A native driver produces `CredentialEvidence` for exactly one of `basic`, `sun`, `java`, `desfire`. Bind transport observations to the transaction using the registered device. Only a profile that can answer a challenge proves the card saw it. In particular a wrapped SUN URL does not authenticate the purchase amount.
5. The designated authority authenticates the evidence, applies [entitlement selection](#07-select-a-right-before-executing-an-action) and checks rights at commit. On main this extends `scanActorChecks`, `scanCapabilityChecks`, `requestHashOf` and `claimOf` for scan actions. Where an action needs a second decision, issue a bounded continuation for the same transaction and step. Bind it to the selected beneficiary, credential generation, explicit choice and every amount. Use a fresh challenge. Never reuse an admission proof to authorize spending.

### Discovery and route selection

The rules below are ordered. Before sending the first command, include any command the OS or reader has already issued in the route state. An ATR, UID, NFC technology or `GetVersion` response may constrain the transport. None selects a person. The application list is issuer-configured and finite. Do not enumerate organizations or on-card applications.

| Situation | Dispatch | Stop rule |
| --- | --- | --- |
| Payment, identity or enrollment purpose | Only a separately initiated, scoped purchase, disclosure or enrollment flow. Require trusted confirmation or an explicit applicable express agreement. | No policy, no session. Never probe EMV, PIV, FIDO or issuer management while checking membership. |
| Known entry, transit or access policy | Try the prescribed application first. A rink using Java presentation targets `F050424B0101`. A DESFire door targets its provisioned DF or approved native route. | A selected application owns the attempt. Absent entitlement, unsupported version, revoked key, authentication error or incomplete exchange ends it. |
| Mixed ISO-DEP lane | Use only a lab-qualified sequence. Example for an admission deployment is Java presentation → DESFire ISO DF → NDEF. A DESFire-first deployment may require a different first command. Honor a matching OS preselection. | Advance only after a definitive, side-effect-free **pre-authentication absence**, such as `6A82` for the exact initial ISO SELECT on a tested route. Any other status needs an explicit profile rule. No continuation after a proof starts. |
| DESFire | ISO name `F050424B0201` or documented engine selection then native application `0x504201` (wire `01 42 50`). Use the provisioned file, key and communication mode. | The ISO name need not select a combined card's DESFire engine. A wrong initial route may require an RF reset. Preserve intent, ask for removal and retap, then use the qualified initial route. |
| Type 4 NDEF or other eligible NDEF | Read the record once. Route a PassBook dynamic URL to SUN verification. Keep static record verification distinct. Do not open URLs. | A malformed protected record, missing fragment, broken read or failed MAC is terminal. Never convert the rejected bytes to a barcode or a Basic request. |
| Positive Basic classification | Accept a stable canonical UID only under a policy explicitly allowing identifier-only credentials and an active Basic binding. A legacy UID-only ISO-DEP card needs an approved legacy profile and completed discovery, or a dedicated supervised lane. | No random ID, ambiguous card, protected binding, unknown secure state, partial read or silent enrollment. An unrecognized UID goes only to a separately authorized assignment flow. |

These AIDs are lab examples. Production requires an allocated namespace and a tested selection matrix. The Java purse AID `F050424B0102` is outside ordinary discovery. No speculative read runs after the first positive match. If two eligible mechanisms are known for one carrier, a signed route fixes which one is authoritative for the action. A choice between *passes* happens after authentication. It never changes the application just used.

For combined cards, require a deterministic first-SELECT contract or constrain enrollment to a single reachable route per purpose. The [French CPS V4 design, §3.6](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0010_desfire_v02_cp.pdf) uses the DESFire engine AID `D2760000850100`, distinct from the NDEF name ending in `01`. This applies to CPS V4 only. The [Cryptnox CLI compatibility notes](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) document a different product's first-command and reset dependencies. A failure after Java selection can mean the channel is still routed to Java. Never interpret it as proof that the DESFire environment is absent. See [dual cards](#13-combined-java-card-and-desfire-credentials).

#### Legacy compatibility boundary

Continue `worker/modules/nfc/systems/registry.ts` (`recogniseTag` tries SUN before UID), `systems/sun.ts` (`verifySunTap`, `sunStale`) and `scan/evaluate-tag.ts` (`tagReadOf`, `planTagReads`, stored-system match). These protect known tag bindings. They cannot reconstruct an ignored record or prove a client finished discovery. `shared/contracts/nfc-tag-read.ts:TagReadSchema` already defines `incomplete`. External `readTag` sets it on card loss after reading the ID and `tagReadOf` rejects it. Preserve it through the native adapters too. Carry a separate refusal for an ambiguous route. Block weak evidence at the server by binding and action policy. Never register the UID of a higher-assurance card as a Basic backup. A low-trust lane must tolerate copied identifiers. Blocking software fallback cannot make UID comparisons authentic.

Keep the current Apple Wallet pass, QR and barcode paths. On both snapshots Android can capture a VAS cryptogram, yet `connectNativeReader` sends an error and calls `unsupported()` for `apple-vas`. iOS reports VAS unavailable. Future VAS and Google Smart Tap use dedicated terminal integrations, keys, merchant or collector configuration and verifier services. [WalletMate II](https://www.acs.com.hk/en/products/641/walletmate-ii-mobile-wallet-nfc-reader-apple-vas-google-smart-tap-certified/) advertises certification. [Apple's program](https://developer.apple.com/wallet/loyalty-passes/) and [Google's terminal requirements](https://developers.google.com/wallet/smart-tap/introduction/overview) still apply to the deployment. Certification alone supplies no PassBook verifier. Where phone-wallet polling conflicts with smart-card discovery, use a certified multiprotocol reader with proven ordering, a separate lane or a guided second presentation.

**Never normalize evidence into a different credential.** In the supplied checkout, `web/scan/input/normalize.ts:normalizeRead` strips control characters from NDEF text. Main's `NDEF_REFUSED` drops the record on those characters and can leave a UID. Neither behavior proves that a protected record was absent. In the proposed driver, validate record type, bytes, framing, encoding and length before display or text cleanup. If an unexpected record precedes a protected one, do not use the first printable text as a substitute. Ignore ordinary unrelated records only under a documented multi-record format. Otherwise stop. Carry the distinction between absence, incomplete capture and invalid proof through every bridge.

### One-hold qualification

Each cell describes a proposed route after qualification. “Online” includes the round trip to the service. A card-holding step may finish before the screen shows a backend decision.

| Credential | Built-in iPhone | Built-in Android | External PC/SC or embedded |
| --- | --- | --- | --- |
| Basic | One foreground hold for a reportable stable ID. | One hold with the allowed technology. | One hold or insertion with a supported UID command. |
| TrueTag | One Type 4 read, then online verification. | One direct Type 4 read, then online verification. | One NDEF capture, then authorized verifier. Fresh verification after keying is a separate tap. |
| Java | One hold if the declared AID routes correctly and the proof fits the deadline. | One hold with ISO-DEP and a qualified exchange size. | One hold or insertion with a verified SELECT route. |
| DESFire | Conditional on exposed tag type, wrapped commands and reachable key service. | Conditional on wrapped commands and reachable key service. | Prefer a wired local SAM for isolated verification or mutation. |
| Dual | Require a compatible discovery list. Change the list before a guided retap if supported. | Require control of first command and an explicit route. Retap for field reset if necessary. | Require control of host probes and field reset. One environment per action. |

Advertise a single tap only for a qualified deployment with unambiguous routing. A retap after uncertainty requests the same transaction. On a remote choice, the existing proof can support a server-only operation within its authorized scope and validity. Require fresh proof for a changed intent or a new card session. A second paid unit, signature or personal disclosure always requires explicit scope.

### State and recovery

```mermaid
stateDiagram-v2
    [*] --> Armed: verify intent and policy
    Armed --> Captured: one reader and target
    Captured --> Selected: allowed route
    Captured --> Retap: qualified route needs new field
    Retap --> Armed: same intent, fresh attempt
    Selected --> Verified: evidence accepted
    Selected --> Refused: invalid or ambiguous
    Verified --> Choice: confirmation required
    Choice --> Armed: signed continuation, retap if needed
    Verified --> Committing: authority reserved and journal durable
    Committing --> Pending: outcome unknown
    Committing --> Approved: commit and receipt verified
    Committing --> Refused: definitive refusal
    Pending --> Approved: committed receipt recovered
    Pending --> Refused: definitive non-commit
    Armed --> Cancelled: cancel before effect
    Approved --> [*]
    Cancelled --> [*]
    Refused --> [*]
```

Before sending any command that might change state, store the transaction, step, expected counter or version, allocation and request digest in a durable journal. Persist the returned receipt before showing success. Card-local offline commits may be approved locally with upload outstanding under [offline policy](#20-offline-authority-and-reconciliation). An uncertain commit is always pending. Query the owning authority, recover the same authenticated receipt or inspect the card's bounded transaction history on retap. A later counter with no matching receipt requires reconciliation. Never send another debit on the assumption that the first failed.

| Trigger | Reader response | Result and next action |
| --- | --- | --- |
| Multiple tags reported, competing readers or unstable target | “Present one card.” | No write. Clear and repoll. Many readers expose only the anticollision winner. Use field geometry, lane spacing and one-card prompts where multiple-card detection is unavailable. |
| Missing app, unsupported version or insufficient capability | “Use a supported reader.” | Refuse unless a qualified same-assurance retap is available. |
| Authentication, replay, scope or stale-policy failure | “Cannot verify this card. See staff.” | Refuse with a stable internal reason. Never disclose another organization's name. |
| RF loss before any effect | “Hold the same card again.” | Discard session keys and partial evidence. Reauthenticate against the same intent and intended binding. |
| More than one eligible pass or explicit consent needed | “Choose a ticket.” or “Confirm $12.50.” | Pause with `choice`. No paid unit consumed. Cancel or expire if the holder does not confirm. |
| Reader crash, cancellation or RF loss after a possible effect | “Checking the last transaction.” | `pending`. Recover by ID after restart, display the single final receipt and require removal before a new action. |

Suggested interaction limits, subject to measurement, are 15 seconds to present at a staffed station, 2.5 seconds per ordinary mobile exchange, one guided reselection and a separate 30-second choice window within signed expiry. Fixed validators use the stricter lane deadline. Use monotonic elapsed time and interruptible I/O. A timeout never resolves financial state. Existing `scanAck` confirms delivery to the page only. Deduplicate by durable transaction and action step, require removal or deliberate rearm for a second ticket, and keep legacy UID/time and reconnect filters for UI noise only.

### Cross-platform qualification

Extend `src/web/scan/input/{native-reader-tags,native-readers,normalize,claim,bus,web-nfc-source}.test.ts` and `reader/{read-tag,reader-source,keyboard-tag}.test.ts` with the same synthetic cases used by each shell. Main adds `native-reader-ownership.test.ts` and `native-reader-keying.test.ts`. Keep byte fixtures under the shared contract owner and exercise them through `tools/check-reader-vectors.ts`. Require the following traces before release.

| Synthetic input and policy | Expected route | Forbidden outcome |
| --- | --- | --- |
| Java SELECT `6A82`, known side-effect-free route, allowed DESFire service | Select the configured DESFire route, authenticate its keys and resolve that right. | Enumerating additional tenants after the match. |
| Java SELECT succeeds, later operation returns `6A82` | End the Java attempt and report the failed stage. | A second application or UID lookup. |
| Stable UID, protected NDEF with bad encoding, missing fragment or invalid MAC | Refuse or request a complete fresh read before any effect. | Basic, barcode or assignment flow. |
| Two slot arrivals, or camera capture while an effect is pending | One lease and at most one effect. Require a fresh presentation for the next action. | Double claim or a result attached to the next guest. |
| Policy changes while a choice is open | Recheck binding, policy and current authority before committing. | Charging a different amount, credential or ticket silently. |
| Old page, new shell or feature list over budget | Remain on explicitly allowed legacy operations. Surface an unsupported secure task. | Downgraded presentation for the secure task. |

Platform details follow in [iOS](#15-ios-reader-integration), [Android](#16-android-reader-integration), [desktop](#17-desktop-pcsc-and-the-acr1555u) and [dedicated readers](#18-dedicated-readers-and-controllers).

---

## 15. iOS reader integration

**Decision.** Use one foreground `NFCTagReaderSession` for the selected task on a capable iPhone. Prefer the per-session discovery configuration available on iOS 26.4 and later. Keep the current iOS 17.4 deployment floor for supported legacy routes. For fixed duty, iPads without tag reading and continuous operation, use a qualified external reader.

### What the app does today

Paths are under `ios/PassBookScanner/` unless specified. This is a source review of `06cb6d6fc1` and fetched main `0cea716cf5`.

| Path | Existing behavior |
| --- | --- |
| `ios/project.yml`, `Info.plist`, `PassBookScanner.entitlements` | Deployment target 17.4. The plist names NDEF DF `D2760000850101` only, FeliCa system codes `12FC` and `FE00`, and an NFC usage description. The supplied build declares `NDEF` and `TAG`. Main declares `TAG` only. |
| `BridgeFactory.swift`, `TagReadHandler.swift`, `ScannerHardware.swift`, `TagReader.swift` | Foreground v2 `tagRead` validates the request and timeout, rejects a busy reader and opens one system sheet. The session polls ISO 14443, ISO 15693 and ISO 18092. When exactly one tag is present, it connects, calls `TagProbe.describe`, sends a result through `ScanHandler.sendTagScan` and invalidates the session. |
| `TagProbe.swift`, `TagRecordParser.swift` | `basics` maps DESFire and ISO 7816 to ISO-DEP, normalizes other families and exposes `NFCNDEFTag`. `describe` probes the chip and calls `queryNDEFStatus` then `readNDEF`. It returns the first usable well-known text or URI, up to 1,024 decoded UTF-8 bytes. A read error can leave only a UID. `secureChip` and `isSecure` are conservative write guards, never evidence of authenticity. |
| `ScanHandler.swift`, `NFCReader.swift` | In the supplied checkout `nfcRead` uses `NFCNDEFReaderSession`, returning a record without UID. In main `ScannerHardware.readNFC` takes the tag reader on v2 when usable. The legacy record-only path itself uses a tag session. This matters for TrueTags whose server record requires presentation of a fixed UID. |
| `TagSessionHandler.swift`, `TagSessionMachine.swift`, `CoreNFCTagSession.swift` | The held-tag path also calls `TagProbe.describe` before delivering a `CoreNFCHeldTag`. Its `transceive` already preserves data and both status bytes for ISO 7816 and DESFire. `ApduAllowList.swift` limits existing page relay commands. |
| `TagWriteHandler.swift`, `CoreNFCTagWrite.swift`, `TagSessionMachine+Write.swift` | Type 2 uses restricted raw frames. Other supported tags use NDEF writes, lock policy and read-back. Main adds `HoldVerifier.swift`, `TagSessionMachine.upgrade` and `TagSessionMachine+Lift.swift` for device-verified holds and a bounded factory keying exchange. |

The code in main has distinct feature and format gates. `ScannerHardware.nfcFormats` lists `ndef` and optionally `tag-uid`. The web's `src/web/scan/platform/key-runtime.ts` (`builtinKeyReady`) and `src/web/scan/tag-job/caps.ts` (`buildCaps`) require the format `tag-write`. A handler advertising the feature `tagWrite` does not supply that format. Do not mark built-in keying ready until a release shell's actual capability snapshot survives the page parser and enables the job. The design preserves read-only assignment independently.

### Build and discovery contract

The app must have the [NFC Tag Reading capability](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.nfc.readersession.formats), `TAG` in its signed `com.apple.developer.nfc.readersession.formats`, and nonempty `NFCReaderUsageDescription`. Check the signed archive and `NFCTagReaderSession.readingAvailable` at runtime. Handle a session-start failure even after the hardware check. Keep `ios/scripts/check-archive.sh` aligned. [NFCNDEFReaderSession](https://developer.apple.com/documentation/corenfc/nfcndefreadersession) remains useful for an NDEF-only task. It provides no general application routing contract.

Proposed lab settings for a general membership scanner follow. Replace private test values with assigned production names before distributing. The DESFire name below assumes the exact card routes an ISO SELECT there. Some configurations also need a distinct vendor engine AID.

```xml
<key>com.apple.developer.nfc.readersession.iso7816.select-identifiers</key>
<array>
  <string>F050424B0101</string>
  <string>F050424B0201</string>
  <string>D2760000850101</string>
</array>
<key>com.apple.developer.nfc.readersession.felica.systemcodes</key>
<array><string>12FC</string><string>FE00</string></array>
```

1. Apple [selects ISO 7816 applications in declaration order](https://developer.apple.com/documentation/corenfc/nfciso7816tag) and reports the first successful selection through [`initialSelectedAID`](https://developer.apple.com/documentation/corenfc/nfciso7816tag/initialselectedaid). A generic ISO card with no match may never reach the delegate. No callback means no decision. A matching NDEF DF can cause a DESFire tag to appear as `NFCISO7816Tag`, as [Apple documents](https://developer.apple.com/documentation/corenfc/nfctagreadersession). Handle both forms.
2. For iOS 26.4+, construct [`NFCTagReaderSession.Configuration`](https://developer.apple.com/documentation/corenfc/nfctagreadersession/configuration) with the approved subset in tested order. [Unknown entries are dropped and an empty list selects all declarations](https://developer.apple.com/documentation/corenfc/nfctagreadersession/configuration/iso7816selectidentifiers). Validate inclusion and order in the signed app before starting. Refuse empty ISO plans when that would widen discovery. Omit `.iso14443` for an exclusively ISO 15693 or FeliCa task. Subsetting controls discovery. It does not enforce authorization.
3. On 17.4 through 26.3 the general session has a static list. Qualify cards against its entire order, including failed SELECTs. A venue needing a different first command must use a restricted build, a supported newer device or a dedicated reader. A retap with the same incompatible first command will fail again. Never include PIV, FIDO, payment network or issuer management AIDs in the membership app. A separately distributed purse-capable client may include the lab purse DF `F050424B0102` and restrict discovery by purpose on 26.4+. Require a side-effect-free SELECT even there.
4. After connecting, adopt an allowed preselection only when the driver can negotiate safely without the missing initial FCI. Otherwise issue an idempotent explicit SELECT with a tested form, or request a qualified fresh-field route. [`sendCommand` checks SELECT by DF name against the plist](https://developer.apple.com/documentation/corenfc/nfciso7816tag/sendcommand%28apdu%3Acompletionhandler%3A%29). Refuse undeclared targets. For `.miFare(.desfire)` use [`sendMiFareISO7816Command`](https://developer.apple.com/documentation/corenfc/nfcmifaretag/sendmifareiso7816command%28_%3Acompletionhandler%3A%29) for the approved wrapped DESFire route. Require a distinct qualification for raw family commands.

### Proposed Swift boundary

Add `CredentialHandler.swift` in `BridgeFactory` and a single `CredentialSession` owner for `ScannerHardware`. Factor the connection callback out of `TagReader` and `CoreNFCTagSession`. Deliver the connected tag **before** `TagProbe.describe`, chip version requests or NDEF status checks. The existing `HeldTag.read` assumes a `TagReadResult`. Introduce an internal connected channel without this assumption. Keep the current adapter wrapping it for legacy writes.

```swift
// Proposed interfaces and control flow. Framework I/O stays on the session queue.
protocol ConnectedCredential {
    var initialAID: String? { get }
    var technology: Technology { get }
    func exchange(_ command: ApprovedCommand) async throws -> CardResponse
}

func open(_ plan: ReaderPlan) throws -> NFCTagReaderSession {
    try plan.validateDeclaredIdentifiers()
    if #available(iOS 26.4, *) {
        let configuration = NFCTagReaderSession.Configuration(
            pollingOption: plan.poll,
            iso7816SelectIdentifiers: plan.discoveryAIDs,
            feliCaSystemCodes: plan.systemCodes)
        return NFCTagReaderSession(configuration: configuration,
                                   delegate: self, queue: ioQueue)
    }
    guard plan.supportsStaticOrder,
          let session = NFCTagReaderSession(pollingOption: plan.poll,
                                            delegate: self, queue: ioQueue)
    else { throw ReaderFailure.unsupported }
    return session
}

func connected(_ channel: ConnectedCredential, lease: Lease) async throws {
    try owner.requireCurrent(lease)
    let route = try policy.route(technology: channel.technology,
                                 initiallySelected: channel.initialAID)
    let result = try await executor.run(route, channel, lease)
    try owner.requireCurrent(lease)
    finishOnce(result, lease)
}
```

The app constructs `ApprovedCommand` internally from the current protocol step. Keep the session and delegate alive, confine framework objects to their serial queue, copy immutable response bytes into the executor and marshal UI changes to the main actor. Preserve the full status word. Treat transport exceptions separately from card refusal. Keep `91AF` chaining inside the DESFire driver. The page never receives a raw transceive method for these profiles.

| State | iOS transition |
| --- | --- |
| Ready → polling | Explicit staff action opens the sheet. Check page trust, current scanner owner, foreground state, signed intent and deadline. Main's `TagReadHandler` accepts at most 60,000 ms. Use a shorter task deadline and respect system invalidation. |
| Polling → connected | Zero or multiple targets means “Hold one card.” Release previous references and repoll. Treat a failed connection as loss. |
| Connected → selected | The route consumes the initial AID and allowed commands. An NDEF selection for TrueTag may read the dynamic message once. Preserve the observed UID, random flag and evidence. Only the verifier assigns assurance. No NDEF convenience call during secure messaging. |
| Selected → committed or pending | Keep the field only for the planned bounded exchange. Finish read-only evidence promptly. On a write, journal before dispatch. If confirmation needs the phone UI, end the sheet and continue with fresh proof after the choice. |
| Any → invalidated | `didInvalidateWithError`, page replacement, session timeout or actual background entry releases the lease. Ignore callbacks for previous generations. Before possible commit, cancellation ends the flow. After possible commit, retain pending state. The system sheet alone may resign active. |

Only one Core NFC reader session can be active system-wide. Apple's [session overview](https://developer.apple.com/videos/play/wwdc2017/718/) describes a 60-second reading window. Do not promise that entire interval or background operation. [`restartPolling(configuration:)`](https://developer.apple.com/documentation/corenfc/nfctagreadersession/restartpolling%28configuration%3A%29) invalidates old tags and applies the override for that restart. A subsequent plain restart uses the original configuration per iOS 27.3 SDK `CoreNFC.framework/Headers/NFCTagReaderSession.h`. Reapply the prepared subset every time. An invalidated session needs a new instance. Repolling does not establish that a combined chip actually lost power.

### Enrollment and alternate transports

- **Built-in.** Use [the enrollment job](#19-enrollment-issuance-and-end-of-life) to activate an installed application. The phone verifies the origin, authorization, available protocol and card's proof, carries a bounded personalized package and confirms read-back. Require the same authenticated application after retap. Keep CAP loading, unrestricted GlobalPlatform management and master-key operations at a controlled station. A browser can initiate a request but cannot authorize a protected write. Main's existing key path in `src/web/scan/platform/native-key-bridge.ts` ends the program session before the fresh verification tap.
- **BLE.** Neither inspected iOS app implements an ACS APDU transport. Add a native adapter with [Bluetooth usage consent](https://developer.apple.com/documentation/bundleresources/information-property-list/nsbluetoothalwaysusagedescription), foreground pairing, operator confirmation and the authenticated [ACR1555U profile](#17-desktop-pcsc-and-the-acr1555u). The [ACS library guide §1.2](https://www.acs.com.hk/download-manual/14206/USR-ACS-lib-update-guide-IOS-Android-V1.01-EN.pdf) describes `ACSSmartCardIO` and `SmartCardIO` frameworks. Confirm distribution rights, reader identity and reconnect protection before enabling. Limit enrollment to proof and activation until a transport is separately approved for keying. A HID keyboard reader stays on the wedge path.
- **USB-C.** Treat as an evaluation route. Apple's [PIV and USB CCID integration](https://support.apple.com/guide/deployment/use-a-smart-card-on-iphone-and-ipad-dep8b8c8927a/web) establishes OS support for compatible combinations. [CryptoTokenKit](https://developer.apple.com/documentation/cryptotokenkit/tksmartcardslotmanager/default) discusses a smart-card entitlement. The installed iOS 27.3 SDK's `CryptoTokenKit.framework/Headers/TKSmartCard.h` qualifies that restriction for macOS and describes the iOS manager as accessible. Verify on the exact signed distribution build, adapter and power source that the slot appears, an exclusive session opens, application commands pass and removal ends it. No USB reader service exists in this app.
- **Wallet.** `ScannerHardware` reports `vas.available = false`. [Core NFC VAS](https://developer.apple.com/documentation/corenfc/nfcvasreadersession) requires separate Apple permission. [ProximityReader loyalty acceptance](https://developer.apple.com/documentation/proximityreader/accepting-loyalty-passes-from-wallet) and [Tap to Pay](https://developer.apple.com/documentation/proximityreader/payment-cards) require their approved integrations. [Payment tag sessions](https://developer.apple.com/documentation/corenfc/nfcpaymenttagreadersession) have regional restrictions. No inference of bank acceptance from ordinary tag reading is valid.
- **iPhone as credential.** This is an independent issuance project. [EEA HCE](https://developer.apple.com/support/hce-transactions-in-apps/) has eligibility and entitlement requirements. [NFC & SE Platform](https://developer.apple.com/support/nfc-se-platform) has territorial, use-case, agreement, applet review and provisioning requirements. Neither follows from the scanner's permission. Enroll a separate digital credential and preserve independent revocation and spending allocations.

### Acceptance

Extend `ios/PassBookScannerTests/{TagRecordParserTests,TagSessionMachineTests,TagSessionHandlerTests,TagWriteTests}.swift`, main's `HoldVerifierTests.swift` and `HoldSessionTests.swift`. Exercise an empty subset, undeclared AID, stale callback, multi-target report, mixed NDEF/Java card, interrupted hold, invalid MAC and cancellation with a commit outstanding. Every case must yield at most one effect.

On signed physical devices below and above 26.4, record the first on-air SELECT for each list order, the returned delegate type, status retention, field reset, time to first result, sheet cancellation, background interruption and retap recovery. Verify actual capability reports across the bridge. Include tags with a missing or malformed NDEF file, repeated SDM reads, both DESFire delegate forms and external-reader removal. A simulator cannot establish RF compatibility.

---

## 16. Android reader integration

**Decision.** Keep the existing Java reader-mode lifecycle. Hand each connected card to a purpose-specific driver before the first VAS or NDEF command. Use built-in NFC by default, USB CCID where a fixed antenna or secure module is needed and managed Bluetooth only after separate qualification.

### Execution path in the repository

The paths below are relative to `android/app/src/main/java/im/plrs/passbook/reader/`. Both `06cb6d6fc1` and fetched main `0cea716cf5` use Java 17, minimum API 26 and target/compile API 36 in `android/app/build.gradle`. The manifest declares NFC permission and optional NFC hardware. The core `NfcController` and `ScanHandler` paths agree across revisions. The programming controls evolved on main.

| Stage | Existing path and behavior |
| --- | --- |
| Arm | `MainActivity` lifecycle, `BridgeRouter` and `HandlerRegistry` drive `ScanHandler.startStop`, `tagRead` and `resumeReader`. Foreground, page ready, settings closed and an armed format or one-shot request are required. Wire v2 accepts `tag` and `wallet-vas`, while omitted formats retain the VAS default. A one-shot tag request lasts at most 60 seconds. `NfcHandler.stateReceiver` observes adapter changes. |
| Detect | `NfcController.begin` calls `NfcAdapter.enableReaderMode` for A, B, F and V, skips the system NDEF check and platform sounds, and requests a 250 ms presence-check delay. The `ReaderCallback` enters `discover`. An exclusive `hold` sink takes priority. Otherwise an atomic busy flag, single worker and generation check serialize reads. |
| Wallet | For a configured combined read with ISO-DEP and Pass Type IDs, `protocol/VasReader.read` first selects `OSE.VAS.01`, validates the directory, then requests Apple VAS data for up to eight IDs. `NfcHandler.read` emits `apple-vas`. `HardwareHandler.capabilitySnapshot` reports that backend VAS verification is unavailable. `src/web/scan/input/native-reader.ts` rejects this cryptogram path. Keep the capture contract separate from financial authorization. |
| TrueTag | `NfcController.readTag` invokes `protocol/NdefReader.readType4` directly. It selects `D2760000850101`, selects capability container `E103`, reads file ID and MLe, then reads NLEN and the NDEF body in chunks up to 255 bytes. Main rejects MLe below 15 and checks a 1.5 s budget before exchanges. The decoded URI or text limit is 1,024 UTF-8 bytes. A matching dynamic URL still requires the [SUN verifier](#06-physical-credential-profiles). |
| Basic | Type 2 uses `NfcA` with SAK zero and `readType2`. Classic, FeliCa and ISO 15693 can report identifiers without this NDEF path. `NfcController.canonicalUid` normalizes ISO 15693 byte order. `NdefReader.uidReportable` allows lengths 4, 7, 8 and 10. `isRandomUid` flags four bytes starting with `08`. ISO-DEP takes precedence over A/B in `techName`. |
| Deliver | `NfcHandler.tag` emits `nfc-tag` through `ScanHandler.deliver`. `ScanGate` uses 1,500 ms for same-source fingerprint suppression, 2,000 ms for acknowledgement and 15,000 ms for an older page's verdict. The two-second duplicate comment in `NfcHandler` differs from executable code. Dynamic reads can differ on each capture. An acknowledgement never proves a business action. |
| Hold | `TagSessionHandler` uses `NfcController.hold` and `TagSessionIo.open(tag, readNdef)`. `protocol/TagSession` and `protocol/ApduAllowList` restrict legacy operations. `release` resumes the desired scan formats. Main adds `HoldVerifier`, `protocol/TagHold` and `protocol/KeyGate` to verify a write authorization and constrain a specific factory-keying sequence. |

Two legacy behaviors need explicit separation from the new path. `NdefReader.fallsThroughToTag` checks `UNSUPPORTED_CARD`. `VasReader.payload` can produce that code for `6A82` at more than one protocol stage. Also, `readTag` can report just the UID after an I/O or parsing failure. `TagSessionIo.open` can do the same. Neither outcome establishes that the secure application was absent. Record the exact failing step inside the driver. Permit another probe only after a qualified initial absence under the [common rules](#14-one-scan-across-five-credential-profiles).

### Proposed integration

Register `CredentialHandler.java` in `HandlerRegistry.java`. Share the existing page trust checks and lock policy. Add `physicalCredentialsV1` only when the shell and page support the new result contract. `beginCredential` takes an exclusive, generation-bound lease. `cancelCredential` cancels polling and in-flight I/O, preserving uncertain writes. Publish `credentialResult` only for the active transaction. A restarted page queries its transaction before arming again.

In `NfcController`, route a leased tag before `VasReader.read` or `readTag`. Factor the connection part of `TagSessionIo` from its probe so the held path cannot preselect NDEF. Add `protocol/CredentialRouter.java` for the testable selection logic. Keep `protocol/ReaderCard`'s USB channel behind the same interface. This Java sketch omits Android thread dispatch and dependency constructors.

```java
interface CredentialChannel extends AutoCloseable {
    TransportLimits limits();
    CardResponse exchange(ApprovedCommand step) throws IOException;
    void close() throws IOException;
}

void handleOnWorker(Tag tag, Lease lease) throws IOException {
    owner.requireCurrent(lease);
    ReaderPlan plan = policy.authorizedPlan(lease);
    try (CredentialChannel channel = channels.openWithoutProbe(tag, plan)) {
        Route route = router.select(channel, plan, lease);
        Evidence proof = route.present(channel, plan.challenge());
        owner.requireCurrent(lease);
        journal.recordSubmission(plan, proof.digest());
        Decision decision = authority.decide(proof, plan);
        if (decision.requiresCardCommit()) {
            owner.requireCurrent(lease);
            journal.prepare(plan, decision);
            decision = route.commitOrRecover(channel, plan, decision);
        }
        journal.record(plan, decision);
        results.publishIfCurrent(lease, decision);
    }
}
```

An outer error boundary preserves `pending` after a possible effect, even on `close` failure. For server effects, persist the transaction and request before calling the authority. The authorization step returns a reservation for card commits. A page reload never replays a mutating APDU. Use the current status and receipt to resume.

| Driver | Routing and constraints |
| --- | --- |
| ISO-DEP | Prefer `IsoDep.get(tag)` over the underlying `NfcA` or `NfcB`. Preserve the underlying tech separately and refuse a Type B PUPI as a Basic identifier. Connect once. Run the authorized Java SELECT or the provisioned DESFire route first. Use wrapped DESFire consistently, including additional frames. Only the selected driver handles response continuation or secure messaging. |
| Legacy | Probe NDEF only in an allowed legacy route. For a Type 4 SUN read, keep one coherent capture including UID and random flag. An incomplete NDEF body, malformed protected record, invalid proof or uncertain technology ends the attempt. A confirmed UID-only route requires a permitted Basic class and active binding. |
| Wallet | Preserve the existing VAS-only flow. Use combined Wallet discovery only with an approved verifier and a card population qualified against that first SELECT. Otherwise present a compatible reader or separate tap. Never issue payment commands in the pass reader. |
| Enrollment | Verify the signed job, application and possession of the expected card, then stage the authorized update, read back version and proof, and confirm the server record. On loss, re-establish identity and inspect that same job. Applet installation and issuer secrets remain at a controlled station or service. |

Android's [reader mode](https://developer.android.com/reference/android/nfc/NfcAdapter) is foreground-only. Keep `FLAG_READER_SKIP_NDEF_CHECK` to prevent an OS NDEF probe from preceding selection. A and B suffice for the ISO-DEP profiles. Include F and V for the legacy families when permitted. Do not depend on deprecated `ACTION_TAG_DISCOVERED` dispatch or background launches. Use the existing foreground lifecycle on resume. On pause, untrusted navigation, settings, screen lock, adapter disable or logout, invalidate the lease, close live technologies and stop or release the held reader. Reject stale callback generations even if Android subsequently delivers a result.

[IsoDep](https://developer.android.com/reference/android/nfc/tech/IsoDep) handles RF block fragmentation. APDU sizes and application fragmentation remain the driver's responsibility. Intersect `getMaxTransceiveLength()`, negotiated application limits, secure messaging overhead and tested hardware limits. Use short APDUs by default. A short case-4 command can occupy 261 bytes, including 255 data bytes. Existing `src/shared/contracts/{reader-bridge,tag-program-bridge}.ts` cap each hex string at 520 characters, only 260 bytes. Keep new traffic native. Require `isExtendedLengthApduSupported()` and independent card and driver support before extended use. Bound response size and frame count separately. Never shorten an authenticated command after sealing it.

Only one [tag technology](https://developer.android.com/reference/android/nfc/tech/TagTechnology) can be connected at once. Do blocking operations off the UI thread. Existing ISO-DEP and Type 2 timeouts are 2,500 and 1,000 ms. Set each timeout to the lesser of the qualified command limit and remaining monotonic task budget. Track all active transports so cancellation can close them from another thread. Distinguish removal, timeout, unsupported technology, invalid status and card refusal. Never log platform exception text carrying a tag identifier.

#### Existing programming caveats

`TagWriteHandler.AndroidNdefPort` asks for `Ndef.get(tag)` or `NdefFormatable.get(tag)`. The [skip-check flag](https://developer.android.com/reference/android/nfc/NfcAdapter#FLAG_READER_SKIP_NDEF_CHECK) explicitly prevents enumeration of `Ndef`. Closing the raw connection cannot add that technology. Generic NDEF writes therefore require a separately qualified route. For an eligible Basic write, use the current constrained Type 2 path where supported, or end polling and discover afresh with NDEF checking enabled. Rebind the authorized job to the new observation before writing. Never apply this recovery to a protected credential.

On main, `HoldVerifier` fetches `GET /api/v1/scan/tags/writes/{id}/hold` at the pinned origin with the device cookie and `x-tag-uid`. `TagHold.verify` limits the window to five minutes. Preserve the native verification, expiry, purpose restrictions and fresh verification tap. The `tagWrite` feature does not satisfy the `tag-write` format check in `src/web/scan/platform/key-runtime.ts` and `src/web/scan/tag-job/caps.ts`. `HardwareHandler` advertises `wallet-vas`, `tag-uid` and `tag-sun` formats on a supported v2 device. Require a release-build end-to-end check before offering built-in keying. Do not expand this page relay into a general management interface.

### USB, Bluetooth and secure modules

- **USB today.** `ReadersHandler` advertises `nfcReaders` on supported USB hosts. `UsbReaders` handles Android permission, detach, a monitor and serialized I/O. `protocol/ReaderModel` recognizes ACS vendor `072F` and product-name matches for ACR1555, ACR1552, ACR1252 and ACR122. `protocol/CcidSlot` reassembles transfers and checks sequence and slot. `ReaderCard` expires idle sessions after 10 s. A 2 s reconnect filter uses ATR, which can match unrelated cards. Keep it out of transaction identity. The current implementation addresses contactless slot zero only.
- **USB proposal.** Keep [USB Host](https://developer.android.com/develop/connectivity/usb/host) permission per attachment. Validate the actual interface, endpoints, firmware and power budget before claiming. Add a separate SAM endpoint and allow only vetted module operations under a terminal policy. The [ACR1555U](#17-desktop-pcsc-and-the-acr1555u) uses distinct USB interfaces. Qualify concurrent use and unplug during a write. If a required module is unavailable, disable that operation. `ReaderModel.passThrough`'s firmware floor of 1.3.1 concerns an ACS raw command. It does not determine ISO-DEP capability.
- **Bluetooth proposal.** `ReadersHandler` returns `READER_UNSUPPORTED` to `readerDiscover` and `readerPair`. The manifest's `BLUETOOTH_CONNECT` alone does not implement discovery. Add an ACS library adapter behind the same lease. Use [runtime scan and connect permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions) on Android 12+, or the appropriate legacy permissions and location policy on older versions. Confirm device identity, authenticate every connection and handle revocation, disconnect and stale callbacks. A keyboard reader stays text-only. Disable personalization over BLE pending separate approval.

[Android HCE](https://developer.android.com/develop/connectivity/nfc/hce) would be a separate holder product using AID routing and `HostApduService`. Reader mode disables card emulation on that controller. A phone credential needs independent keys, revocation and allocations. HCE support establishes no native DESFire compatibility.

### Acceptance

Extend `android/app/src/test/java/im/plrs/passbook/reader/ScanGateTest.java` and `protocol/{NdefReaderTest,VasReaderTest,ReaderModelTest,CcidTest,ReaderCardTest,ReaderArmsTest,TagSessionTest}.java`. Main also has `HoldVerifierTest.java` and `protocol/{ReaderCardHoldTest,TagSessionHoldTest,ZeroKeyLiftVectorsTest}.java`. Exercise initial SELECT absence versus a later `6A82`, NDEF failure after UID capture, cancellation during a blocked call, stale generations, interleaved barcode and card, bounded continuation, failed hold, wrong job and recovery of a committed write.

Use signed builds across the minimum and current OS families and multiple NFC controllers. Record technology lists with and without skip-check, first card command, maximum successful command and response, polling interference, talk time, held-card duplicates, USB permission loss, powered hub behavior, SAM concurrency and BLE reconnect. Require one result per transaction, zero unapproved writes and no legacy fallback after a secure failure. These are release criteria, with physical coverage outstanding.

---

## 17. Desktop, PC/SC and the ACR1555U

**Decision.** Use the owned ACR1555U over USB as the first contactless test reader. Pair it with an inexpensive full-size contact reader for contact-only applications and recovery. A signed local host owns the card, protocol, journal and policy. Keep the existing `/scan` UI through a narrowly authorized extension on managed desktops. Use the same host with a native UI where extensions or a browser are unsuitable.

### What is already usable

The two inspected revisions have the same Python station. `sdk/python/src/passbook/station/_card.py` uses `pyscard` for `pcsc_readers`, `pick_reader`, `PcscReader` and `_PcscCard.transmit`. `_loop.py` (`run`) waits for placement and removal. `_relay.py` (`program_tag`, `_drive`) selects NDEF, obtains the NTAG version, signature and initial authentication response, then calls `Relay.start` on `/api/v1/nfc/tag-programs`. Authentication, optional reauthentication and probe, ordered script, `read_url` and `Relay.result` implement the read-back flow. Interruption leads to best-effort abort and server-assisted resume on the next hold.

`docs/developers/guides/tag-station.md` explicitly calls this preview, requires a Live `nfc:program` key and names ACR1252U and ACR1552U. The guide gives no ACR1555U acceptance result. Reuse its transport tests in `sdk/python/tests/test_station.py` and the existing job semantics. Keep the privileged station separate from a front desk. A scanner browser must never obtain the station key or use the relay to drive arbitrary commands.

The current browser's `src/web/scan/input/native-readers.ts` and `src/web/scan/input/reader/reader-source.ts` consume a native bridge. There is no cross-platform PC/SC service in that path. Android's `UsbReaders.java` implements a CCID client for the contactless slot. The [Android](#16-android-reader-integration) and [iOS](#15-ios-reader-integration) chapters separate that support from the proposed mobile BLE adapters.

### ACR1555U-A1 evidence

Vendor documents and downloads were checked on **2026-12-26 UTC**. These are specifications, with no physical measurement of the owned device.

| Item | Documented capability | PassBook qualification |
| --- | --- | --- |
| Hardware revision | [ACS reference manual v2.02, section 1.1](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) identifies Rev 1, Nov 2024, serial prefix RR629, manual 1.x. Rev 2, Jan 2026, RR662, has enhanced battery life and the v2 manual. | Inventory the actual revision, USB descriptors, firmware and driver. The ACS download identifier can return the current PDF even for a URL naming an older version. Obtain the matching manual for Rev 1. Pin a qualified combination and retest upgrades. |
| RF | [Technical specification](https://www.acs.com.hk/download-manual/14197/TSP-ACR1555U-A1-1.09-EN.pdf) lists ISO 14443 A/B parts 1–4, ISO 15693, ISO 18092, FeliCa, MIFARE and NFC tag types 1–5. It gives up to 848 kbit/s for ISO 14443 and up to 50 mm depending on tag. | Qualify field geometry and actual tap times. Anticollision alone does not promise a multiple-card warning. The reader also has an emulation mode. Disable it for scanning. |
| Host | [ACS product and download page](https://www.acs.com.hk/en/products/622/acr1555u-secure-bluetooth%C2%AE-nfc-reader/) lists USB-C, USB full-speed CCID, BLE 5.2, rechargeable battery, USB firmware upgrade and Bluetooth keyboard mode. | Select CCID or authenticated BLE reader mode. HID produces keystrokes only. Require power and cable validation for long sessions, firmware inventory and an upgrade rollback or replacement plan. |
| APDU | Manual sections 2, 5.5.1–2 and 5.5.4 cover extended APDUs up to 64 KB, identifier pseudo-APDUs, ISO 14443-4 transport and a distinct ISO 14443-3 pass-through command `FF 00 00 00` requiring FW 1.3.1. | Validate command and response limits across the entire stack. Prefer short APDUs. The raw command floor applies to that feature only. The current web relay has much smaller limits. |
| SAM | The technical specification lists one standard SIM-size contact slot, ISO 7816 T=0/T=1 and classes A/B/C. Manual section 2 lists only class A. Section 5.4.1 says ACOS6-SAM is included only in the SDK package. | Treat the owned reader as having **no provisioned SAM** until verified. Confirm electrical classes for this revision and the selected module. Require authorized host access, issuer configuration, recovery and timing tests. A full-size card cannot use this slot. |

The [reference manual](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) describes separate USB endpoints in section 4.3.2. The contactless interface uses EP1 bulk and EP2 interrupt, the SAM uses EP3 bulk. In the BLE protocol, section 5.2.3 assigns slot `00` to the contactless interface and `01` to the SAM. Discover the actual USB interfaces or OS logical readers. Do not map USB by copying the BLE slot number. Verify simultaneous PICC and SAM operations and the order of resets.

**PassBook-specific firmware gate.** In the Android shell `UsbReaders` reads the firmware string and `protocol/ReaderModel.passThrough` returns true only for a recognized ACR1555U reporting at least 1.3.1. In fetched main, `src/web/scan/platform/key-runtime.ts:usbKeyReader` and `src/web/scan/tag-job/caps.ts:buildCaps` require this flag on a ready USB slot. The capability report also checks the hold, programming and blank-keying features. A missing firmware string can therefore suppress programming even where ordinary ISO-DEP reads work. The Python station has its own transport. Require each path to qualify independently.

The [MIFARE SAM AV3 data sheet, pages 1–4](https://www.nxp.com/docs/en/data-sheet/MF4SAM3X_S.pdf) lists ISO 7816 T=1 classes A/B/C and DESFire EV3 support. Those match candidate interface requirements. Require a finished SIM-size SAM with issuer control. NXP's `MF4SAM3X84/9BA659` denotes a tape module and carries a PCM1.5 manufacturing transition notice. Qualify the actual finished product, exact commands, host authentication, keys, library licensing and driver coexistence. An ACOS6-SAM supplied with a development kit cannot establish this compatibility.

The same manual's sections 5.5.2 and 5.5.8 describe a critical routing constraint. Windows smart-card Plug and Play can send commands on insertion. DESFire's first command may fix wrapped versus native mode until reset. Use ISO-wrapped mode throughout where supported. Inspect the on-air sequence before attributing a failed selection to the card. Test any OS middleware, smart-card login and PIV discovery in the deployment image. Use a controlled reader host for routes needing a first command that the OS cannot guarantee.

#### Published software and missing work

Versions are observations from the [ACS download catalog](https://www.acs.com.hk/en/products/622/acr1555u-secure-bluetooth%C2%AE-nfc-reader/). They are candidate baselines, without a claim that later or older builds are interoperable.

| Host | USB | Bluetooth APDU access | Deployment |
| --- | --- | --- | --- |
| Windows | PC/SC installer 1.0.6.2 contains driver 1.0.6.0. Compare with the in-box driver. | BLE PC/SC driver 1.0.3.1 listed. | Start with USB. Verify reader names, SAM exposure, reset, Plug and Play and driver signing. |
| macOS | ACS PC/SC package 1.1.13 listed. Test system CCID support first. | No macOS BLE PC/SC package identified on this listing. | USB and a signed, notarized host. Verify permissions and Apple silicon support for the exact package. |
| Linux | ACS PC/SC package 1.1.13 listed. Validate the selected `pcscd` and CCID stack. | No Linux BLE PC/SC package identified on this listing. | USB with restricted service and device access. Qualify reconnect on the deployed distribution and architecture. |
| Android | USB EVK 1.1.8 listed. Existing code owns CCID directly. | SmartCardIO EVK 0.6.2 lists extended APDUs. | Preserve the USB implementation. Add distinct BLE and SAM drivers. |
| iOS/iPadOS | No PassBook implementation. Test OS CCID slot exposure on eligible USB-C hardware. | SmartCardIO EVK 0.7.0 lists iOS 15+ and extended APDUs. | Prefer built-in iPhone NFC. Qualify BLE for desks and iPads, then evaluate USB independently. |

The [ACS mobile library guide](https://www.acs.com.hk/download-manual/14206/USR-ACS-lib-update-guide-IOS-Android-V1.01-EN.pdf) identifies Android `acssmcio` and `smartcardio` AARs and iOS `ACSSmartCardIO` and `SmartCardIO` frameworks, including OpenJDK-derived components. Before inclusion, obtain supported binaries, redistribution and notice terms, security update commitments and any gated BLE authentication documentation. Public EVK listings alone do not establish production licensing. The packages were not installed or exercised.

For BLE, bind a station to one approved device through supervised pairing and proof of possession. Require authenticated link protection on reconnect and application-level card authentication. ACS describes mutual authentication in section 5.2.5 and warns that incorrect authentication keys can render the reader unusable. Require a vendor-supported provisioning and replacement procedure with per-device credentials before changing settings. Do not rely on a shared factory setting, device name or Bluetooth address. Keep key injection on controlled wired equipment.

#### What this reader can replace

| Task | Candidate use | Missing dependency or limit |
| --- | --- | --- |
| Basic | Read supported stable IDs through PC/SC or the existing Android adapter. Read Type 2 where the transport supports the required frames. | Qualify UID format and byte order per family. A keyboard path can carry a string only. |
| TrueTags | Read Type 4 NDEF on NTAG 424 DNA. Evaluate the Python station over USB for fresh stock, resume and read-back. | SUN verification and personalization still require the authorized verifier and program job. Verify chained responses, counter behavior, field loss and RF reset. |
| Java Card and GlobalPlatform | Exchange ISO 7816-4 APDUs with an ISO-DEP card. Use authorized management tooling over contactless only if the card issuer permits it. | SCP03 support, keys, installation rights and permitted interface belong to the issued product. Use contact for contact-only administration. |
| DESFire and dual | Wrapped DESFire and explicit Java selection are candidates on the same antenna. | Qualify each first-command route and any field reset. Verify SAM or service integration. Do not assume inter-environment calls or an atomic update. |
| Enrollment | Prove possession and activate or update preinstalled applications in an approved host. | A personalizer still needs controlled stock, secure key services, authorization, audit and verification. |
| Personal signing | Candidate for contactless PIV secure messaging and VCI in a separate client. | Require the exact card, applet, policy, middleware and [fresh 9C NFC signature test](#28-piv-over-nfc-and-the-virtual-contact-interface). No trusted PIN pad or document display is specified. Use trusted host UI or a dedicated signing reader. |
| Wallet and payments | Treat as a proprietary credential transport for an authorized purchase by reference. | No basis for ordinary EMV acceptance, approved VAS or Smart Tap service, or transaction confirmation from the reader alone. Even [WalletMate II certification](https://www.acs.com.hk/en/products/641/walletmate-ii-mobile-wallet-nfc-reader-apple-vas-google-smart-tap-certified/) leaves issuer integration and the PassBook verifier to be provided. |

For full-size contact cards, add the [ACS ACR39U-UF](https://www.acs.com.hk/en/products/422/acr39u-uf-smart-card-reader/) for USB-C or [ACR39U-U1](https://www.acs.com.hk/en/products/302/acr39u-smart-card-reader/) for USB-A. Both are PC/SC contact readers supporting T=0/T=1. A trusted PIN-entry requirement calls for a separate verified PIN-pad product. Doors, transit, unattended payment and industrial issuance have different environmental, safety, throughput and certification requirements. See [dedicated readers](#18-dedicated-readers-and-controllers).

### Browser to native service

Adopt the [PC/SC interface](https://pcscworkgroup.com/specifications/) behind a signed local application running as the signed-in station user. Use WinSCard on Windows, the system PC/SC framework on macOS and [pcsc-lite](https://pcsclite.apdu.fr/api/group__API.html) on Linux. Respect [macOS smart-card integration](https://support.apple.com/guide/deployment/intro-to-smart-card-integration-depd0b888248/web) and avoid claiming the operator's login reader. A dedicated kiosk can run the same core under a restricted service account with one approved UI.

Use `SCardListReaders` and `SCardGetStatusChange` for approved slots, `SCardConnect`, bounded `SCardBeginTransaction`, `SCardTransmit`, `SCardEndTransaction` and `SCardDisconnect`. Distinguish host errors, card status and verified business receipts. The PC/SC transaction serializes access to a card handle. [Windows resets an idle transacted card after five seconds](https://learn.microsoft.com/en-us/windows/win32/api/winscard/nf-winscard-scardbegintransaction). Collect choices before the physical commit, release on timeout, and authenticate again after any reset. Never infer rollback of a card write from a disconnected handle.

```mermaid
sequenceDiagram
    participant UI as Paired /scan tab
    participant Ext as Managed extension
    participant Host as Signed reader host
    participant Auth as Cloud or delegated authority
    participant Card as PC/SC slot
    UI->>Ext: Open scanner session
    Ext->>Host: Native message with browser-verified context
    Host-->>Ext: Signed reader challenge
    Ext-->>UI: Challenge bound to this tab
    UI->>Auth: Paired scanner session and challenge
    Auth-->>UI: Signed authorization bound to reader
    UI->>Ext: Scoped authorization
    Ext->>Host: Forward for independent verification
    Host->>Auth: Prove reader possession over authenticated channel
    Auth-->>Host: Signed policy
    UI->>Ext: beginCredential with authorized intent
    Ext->>Host: Bound request and sequence
    Host->>Card: Select and authenticate one application
    Host->>Auth: Evidence for this intent
    Auth-->>Host: Decision or write reservation
    opt Card is the delegated authority
        Host->>Host: Persist prepared step
        Host->>Card: Authorized commit
        Card-->>Host: Receipt or response loss
    end
    Host->>Host: Record receipt or pending recovery
    Host-->>Ext: credentialResult projection
    Ext-->>UI: Match original document and transaction
```

1. **Install and pair.** The signed host generates a non-exportable device key where available. Pair it through the existing scanner administration flow with a short-lived, single-use challenge displayed by the host. An authorized operator confirms scanner, organization, mode, physical reader and site. The authority binds a reader certificate to those limits. The host uses authenticated TLS with its registered key to fixed service endpoints. The scanner session and staff authorization remain separate requirements.
2. **Constrain browser access.** A managed Chromium extension declares [`externally_connectable`](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable) for the exact production site. Check browser-supplied sender origin, URL normalized to the approved `https://passbook.mobile/scan` route, top-level frame, tab, document ID and active profile on connection and dispatch. Bind to one visible tab. Reject nested, opaque, private, untrusted or navigated contexts. Use a separate extension identity, trust roots and host profile for Test. The [Native Messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) allows only the installed extension ID. No listener on a TCP port. A separate privileged service, if necessary, accepts only authenticated OS peers on a restricted local pipe.
3. **Bind the session.** The host creates a nonce and signs its reader identity and session request. The paired page obtains a short-lived signed authorization binding that nonce, scanner, origin, reader, session, mode, epoch and allowed purposes. The host verifies it independently against a pinned authority. Only an opaque local lease handle, monotonically increasing request number and a bounded result travel back to the tab. Reject a stale nonce, repeated sequence with changed content, wrong document or expired lease. A duplicate transaction with the same content returns status. The extension cannot authorize a business operation by itself.
4. **Limit commands.** Expose capability summary, `beginCredential`, `cancelCredential` and status by transaction ID through the [shared interface](#14-one-scan-across-five-credential-profiles). Use strict versioned schemas and a proposed 16 KiB control message limit. Resolve approved payloads from the authority directly. Disallow raw transmit, reader control, arbitrary paths and URLs, display injection, key export, PIN or document signing. Recheck signed intent and user authority at commit. The host displays sensitive details from signed data and obtains required consent through a trusted channel independent of page text.
5. **Handle loss.** If extension, tab or session disappears, invalidate the lease. Stop polling and keep a possible commit pending. A reconnected UI can only retrieve that station's authorized result. With no internet use a signed venue delegation. Isolated operation requires a pre-enrolled local host, valid cached policy, local staff authentication where required, secure time and a durable journal. If local authentication or the page cannot cold-start, use the approved native UI or refuse. Never grant an offline browser a new station pairing.
6. **Contain compromise.** Minimize host privileges. Restrict native binaries and manifests to trusted installation paths, verify updates and maintain a minimum approved version. Rate-limit calls. Keep personal data, cryptograms, APDUs, UIDs, station keys and payment information out of browser storage, logs and crash reports. Record only state, route, duration, error code and opaque transaction references under the applicable retention rules.

The page may be compromised even at a permitted origin. The explicit authorization, native policy check, trusted customer confirmation and independent transaction journal bound that risk. A compromised operating system still warrants reader revocation and assessment of all unreported transactions. Exclude unmanaged desktops from offline financial authority.

#### Deployment alternatives and acceptance

Keep the normal web app for camera, barcode and legacy NDEF. [Chrome 143's Web Smart Card API](https://developer.chrome.com/release-notes/143) targets Isolated Web Apps. It does not grant PC/SC to an ordinary hosted scanner. Revisit this alternative for managed installations with equivalent origin, key, consent and journal guarantees. [Mozilla native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) uses a different host manifest and needs a separately qualified page bridge. Use a signed native client on unsupported browsers.

Add a desktop transport next to `src/web/scan/platform/native-runtime.ts` and negotiate ownership through main's `page-bridge.ts`. Keep framing tests beside `src/shared/contracts/credential-bridge.ts` and reuse `tools/check-reader-vectors.ts` for cross-runtime fixtures. Test a second tab, navigation, revoked device, copied lease, nested frame, changed amount, oversized request, unsigned host, interrupted card update, hostile reader response and a crashed host. A request outside the lease must cause zero card I/O. For each approved driver, verify insertion, removal, exclusive access, reset, selection order, short and extended boundaries, SAM co-use, disconnection after commit and recovery after OS restart. Record unsupported combinations explicitly.

---

## 18. Dedicated readers and controllers

**Decision.** Match the hardware to the decision authority and physical duty. Keep phones for supervised portable scans. Use a managed desktop or kiosk host at a counter, a local access controller for locks, and purpose-built validators where the radio, sensors and decision must work through disconnection. A universal protocol menu would put the wrong decision in the operator's hands.

### Deployment profiles

Each row describes a proposed deployment. Where a network exists, the transaction still has one designated writer. Internet loss does not transfer authority to an arbitrary reader.

| Deployment | Hardware | Interaction and decision | Disconnected limit |
| --- | --- | --- | --- |
| Staff scanner | Managed iPhone or Android phone, built-in NFC and camera, optional powered external reader | Existing scan view chooses the event or action. One result, with holder choice for scarce rights. | Use a signed grant or venue decision. No isolated DESFire operation requiring an unavailable key service. |
| Front desk, reception and rental | Windows, macOS or Linux workstation, USB PC/SC antenna, staff display, customer display where needed | A paired operator requests lookup, assignment, entry or a specific rental. Confirm the selected guest, item or package before mutation. | Only pre-authorized local tasks. No fresh reassignment of a globally transferable right without its owner. |
| Event gate | Handheld or fixed antenna, QR imager, staff result display, resilient LAN, local server and backup power | Admission intent names gate, direction and event. A local authority serializes ticket and capacity claims across gates. | Require exclusive gate allocations or a qualified card redemption protocol for hard single use. Otherwise apply explicit risk policy or refer to staff. |
| Concession or POS | Staff host, customer-facing display, contactless reader and separate approved bank terminal | Bind order, merchant, total and currency before tapping. Show funding source, confirmation and one state. | Accept an exclusive prepaid allocation or an authorized merchant risk program. Label a deferred claim distinctly. No offline bank approval from an identifier. |
| Self-service kiosk | Locked-down tablet or embedded Linux host, secured antenna, privacy screen, optional QR imager | Present only the kiosk-safe result. Staff intervention uses an independently authenticated workflow. Remove personal state after each interaction. | Require cached kiosk authority, physical reader pinning, safe cold start and an available escalation path. Disable privileged enrollment. |
| Door, hotel room, staff entrance | Hardened exterior reader, protected-side controller, door contact, request-to-exit input, supervised power and site-approved lock hardware | Authenticate a site credential, authorize locally, pulse the configured door and report actual contact state. | Enforce local schedules and bounded revocation age. Preserve site-approved safety behavior when policy or controller is unavailable. |
| Turnstile | Reader, lane controller, direction and passage sensors, supervised actuator, accessible alternate lane | Authorize one passage for one claim. Distinguish attempted entry, release and sensed passage. | Use assigned capacity and replay limits. Do not restore a consumed ticket merely because no movement was observed. |
| Locker | Reader and cabinet controller with compartment sensor, clock and protected local storage | Bind a lease to locker and audience. Only that controller authorizes open or release. Confirm the door closed before reassigning. | Honor current leases within fixed validity. Recovery requires audited staff access. Prevent concurrent reassignment elsewhere. |
| Transit validator | Rugged validator, RF antenna, SAM where required, protected clock, durable storage, route data, power conditioning and link | Select the operator and tap direction from vehicle, stop or gate context. Show accepted ride, transfer or inspection referral. | Use the operator's signed fare and deny data and the selected transit authority. Retain evidence for delayed settlement. |
| Inspection | Managed handheld with approved NFC channel, QR imager and secure module when symmetric proof is required | Verify the ticket or journey receipt, reveal only inspection fields and record an inspection. | Read-only verification within freshness. Do not issue a second boarding, close the trip or debit a fare. |
| Issuance | Restricted workstation, contact and contactless readers, stock tracking, secure key service, printer or bureau | Separate stock loading, personalization, verification and release roles. Check each installed environment independently. | Preserve an interrupted manifest. Do not release stock or silently activate a partially verified carrier. |

A staffed checkout can use the [desktop bridge](#17-desktop-pcsc-and-the-acr1555u) on a shared computer with independent staff, customer and reader scopes. A door controller has no reason to host a customer web session. Use the same [intent, evidence and result model](#14-one-scan-across-five-credential-profiles) at the controller boundary, applying the smaller interface below when partner hardware cannot produce portable cryptographic evidence.

### Hardware candidates and evidence

The following vendor capabilities were checked on **2026-12-26 UTC**. The combinations have not been qualified together.

| Candidate | Vendor evidence | Decision and missing evidence |
| --- | --- | --- |
| [ACS ACM1552U-Z2](https://www.acs.com.hk/en/products/587/acm1552u-z2-small-nfc-reader-module/) | USB CCID, PC/SC, integrated antenna, ISO 14443 A/B, ISO 15693 and ISO 18092. | Evaluate inside a counter or kiosk with an embedded Linux host. Measure after enclosure integration. Budget a separate secure module path if necessary. A bare USB module is insufficient as an outdoor lock controller. |
| [NXP PN5180](https://www.nxp.com/docs/en/data-sheet/PN5180A0XX_C3_C4.pdf) with [MIFARE SAM AV3](https://www.nxp.com/docs/en/data-sheet/MF4SAM3X_S.pdf) | NFC front end and separate security module. The SAM data sheet lists DESFire EV3 and limits direct X-mode to RC663, RC52x and PN512. | Use host-mediated S-mode with PN5180. Consider custom boards only where volume, antenna or timing justifies RF, firmware and compliance engineering. Provide a host MCU, approved reader library, antenna, power and protected storage. |
| [ACS ACR350](https://www.acs.com.hk/en/products/544/acr350-secure-validator-with-qr-code-scanner/) | Linux, DESFire and Calypso listed, QR imaging, four SIM-size SAM slots, Ethernet, isolated GPIO, IP65 and IK08. Bluetooth needs a dongle. | Evaluate for transit or high-volume gates only with a supported SDK, signed deployment rights, operator approval and measured power-loss recovery. Verify OS maintenance, RF routing and each SAM. Published PCI and payment claims do not certify PassBook's application or establish acquirer acceptance. |
| [STid Architect](https://stid-security.com/products/architect-reader/) or [HID Signo 40](https://www.hidglobal.com/products/40) | STid lists DESFire EV3 and OSDP variant `ARC-W33-A/PH5-7OS/y` for secure private ID and/or serial output. The `103-7OS` variant lists only the serial. HID lists DESFire and OSDP. | Evaluate the secure configuration only. Require written support for the site's protected application, key provisioning, field format, secure messaging and removal of serial fallback. Neither listing establishes Java applet routing. |
| [AXIS A1210](https://help.axis.com/en-us/axis-a1210) or [Mercury MP1502](https://www.mercury-security.com/products/mp1502/) | AXIS supports up to two readers at a door. Mercury offers two local openings, two to four readers, OSDP, Ethernet, decision and storage functions per the [controller specification](https://www.mercury-security.com/wp-content/uploads/2026/11/PLT-07611-A.5-Mercury-MP1502-Controller-Installation-and-Specifications.pdf). | Evaluate AXIS for one door or Mercury for a compatible partner site. Require OEM software support, verified protocol profile, offline schedules, credential field width, audit export and secure commissioning. Neither listing establishes arbitrary PassBook APDU support. |

In [S-mode](https://www.nxp.com/docs/en/application-note/AN12701.pdf), the host exchanges protected protocol messages between RF and module. In X-mode the SAM controls a supported front end directly. For an X-mode prototype use the [NXP board with CLRC663](https://www.nxp.com/docs/en/user-guide/UM11316.pdf). Qualify key injection, host authentication, secure messaging, transaction MAC, command timing and the actual issuer profile on both paths. The [SAM AV3 fact sheet](https://www.nxp.com/docs/en/fact-sheet/MIFARESAMAV3FS.pdf) lists 128 symmetric key entries. Budget for separate roles, rotation and administration. Avoid provisioning unrelated tenant roots to every terminal.

### Access controller integration

[SIA OSDP 2.2.2 and IEC 60839-11-5:2020](https://www.securityindustry.org/industry-standards/open-supervised-device-protocol/) define reader-to-controller communications. Use OSDP Secure Channel on supervised RS-485 connections. Require distinct per-device secure channel base keys, controlled initial provisioning, authenticated rekeying and protected key custody. Disable installation mode after commissioning and refuse a return to cleartext or Wiegand. Require the exact ACU and peripheral firmware and supported profiles in the [SIA verified directory](https://www.securityindustry.org/industry-standards/open-supervised-device-protocol/sia-osdp-verified/sia-osdp-verified-products/), plus a site compatibility test following [SIA deployment guidance](https://www.securityindustry.org/2026/02/10/implementing-osdp-access-control-follow-this-simple-checklist/).

```mermaid
flowchart LR
    C[Card] -->|Credential proof| R[Exterior reader]
    R -->|OSDP Secure Channel| A[Protected controller]
    A -->|Bounded release| L[Lock or lane]
    L -->|Position or passage| A
    A <-->|Policy and events| S[Site service]
    S <-->|Authenticated sync| P[PassBook]
```

1. **Credential verification.** The organization and its integrator approve one card application and provision the corresponding reader keys. The reader authenticates the card and reads a site-specific opaque reference under the agreed protection. For a controller accepting card numbers, allocate a unique, non-reused reference in its supported range. Enforce uniqueness in that site and generation, preserve leading bits and test full-width round trips. Reject any implicit truncation or UID mapping.
2. **Authorization.** The controller checks reader address, door, reference, active assignment, schedule, deny state and local anti-passback. If only the authenticated reader's output is visible, record the evidence as a partner reader assertion. The secure channel protects that link. It gives the cloud no independent card proof. For a custom Java route requiring challenge evidence, procure an explicitly supported transparent path or use a PassBook-native verifier plus an approved controller adapter.
3. **Actuation.** The protected controller applies the site's interlocks and operates the relay. A grant, release, door opening and directional passage are separate events. A simple door contact cannot count people. Keep a durable local command ID and never re-fire an uncertain release from an upload retry. At a controller without command idempotency, the boundary is a single local request followed by sensor inspection and staff resolution.
4. **Feedback.** The site adapter maps controller event IDs, door, direction, decision, reason, policy generation, local sequence, observation time and any passage sensor result into a tenant-scoped journal. Preserve the original source and proof level. On replay, update reporting once. Never run another admission or unlock during reconciliation.

For an existing building, prefer the organization's existing controller and approved reader configuration. A contracted site application can be provisioned alongside the PassBook applet. If the OEM cannot load the required credential or enforce its proof, keep its separate credential or replace the affected reader with the owner's approval. See [access policy](#22-physical-access-control). No import of arbitrary badges is required.

Ingress on stale authorization normally stops or routes to staff. Egress and emergency release remain local and independent of PassBook, the network and reader authentication. For US workplaces, [29 CFR 1910.36(d)](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36) sets exit-door requirements and limited exceptions. The facility's qualified life-safety designer and local authority must approve the door-specific power-loss, alarm, accessibility and emergency behaviors. Do not impose a universal relay state.

### Embedded authority and repository integration

Use a signed firmware or OS image, verified boot, hardware-protected reader key, monotonic boot state, protected time reference, encrypted local journal, power-loss-safe storage and watchdog. A site service distributes signed configuration and revocations over mutually authenticated links. Cache the last valid bundle and generation. A disconnected terminal must prove its permitted scope, clock health, current policy, allocation and remaining journal space before arming. The [offline specification](#20-offline-authority-and-reconciliation) owns expiry and reconciliation rules. Loss of the venue LAN cannot create another copy of a venue-owned right.

| Integration | Existing path and proposed change |
| --- | --- |
| Operator and kiosk | `src/shared/scan-roles.ts` separates trusted role from display type. `src/shared/contracts/nfc-reader.ts` (`readerMayRead`) requires kiosk enablement and staff-menu pinning. Wire effective settings and epoch through `src/web/scan/platform/reader-runtime.ts`. Keep `src/worker/modules/kiosk/` permissions and `src/web/scan/kiosk/` guest-safe projections. A screen or monitor cannot acquire an antenna. |
| Device trust | Main's `src/worker/modules/scan/device-reader.ts` (`readerFieldsOf`) carries settings and status. Extend management to register a reader certificate, installed profile, location and authority limits. Machine credentials have independent enrollment and revocation. Never assign a staff login or trust reported hardware status as proof. |
| Admission | Reuse `src/worker/modules/scan/access.ts` (`planAccessReads`, `scanAccessOf`, `accessStop`), `act-check-in.ts` (`commitCheckIn`) and `act-check-in-occupancy.ts` (`planOccupancyCommit`). Preserve the existing online grant. A delegated action imports a receipt under its own generation. Sensor observations must not increment the same attendance count again. |
| Offline | `src/web/scan/machine/reduce-read.ts` presently excludes raw tag reads from the offline code path and produces `TAG_OFFLINE`. Add signed evidence and authority-specific receipts to the new path. Never synthesize a barcode from an ambiguous NFC read. Keep existing code batches compatible. |
| Operations | Extend `src/web/scan/hardware/` status and administrative device views with approved firmware profile, latest policy generation, last successful sync, journal utilization, clock state and module availability. Expose aggregate health and stable errors, with no raw credential, key or APDU data. |

### Qualification

Test the integrated enclosure, antenna placement, expected metal surroundings, adjacent lanes, stacked cards, gloved use, screen readability, accessible routes, cable and network failure, interrupted power, restart without internet, storage full and module removal. For each controller pair, prove protected selection, rejection of serial-only presentations, secure channel recovery, reporting of tamper, wrong door refusal, no repeat release after duplicate events and correct sensor reporting. Include a witnessed safety test under the facility's authority. For validators, require sustained peak throughput, hot and cold starts, receipt survival after power loss, out-of-order depot sync and no duplicate debit. An approved model name alone is insufficient release evidence.

---

## 19. Enrollment, issuance and end of life

**Decision.** Install approved applications and establish roots before distribution. A holder can use a phone to claim pre-personalized stock, add a consenting organization, refresh scoped grants and manage account links when the exact RF path qualifies. The issuer or its bureau controls card management. No applet download from a scanner web page.

### Reuse and extension

On [main](#03-what-the-platform-implements-today), preserve the following paths under `src/worker/modules/`.

| Current function | Reuse | Extend |
| --- | --- | --- |
| `scan/tags-inspect.ts:inspectTag`, `tags-bind.ts:bindOnScanner`, `nfc/enrollments.ts:requestEnrollment` | Inspect, preview warnings and required approval before committing. A remote scanner request lasts 90 seconds. | A new enrollment intent may target an authenticated holder phone, a named staff scanner or a bureau station. Retain separate initiator and operator. |
| `nfc/tag-jobs.ts:createTagJob`, `tag-jobs-actions.ts:{getTagJob,cancelTagJob,takeOverTagJob}`, `tag-job-start.ts:startJobTag` | A job owns the target, count and binding. The device supplies the read. Basic writes, spares and prepared SUN links remain there. | Reuse operator, progress, cancellation and audit concepts. Add a sibling personalization job with typed per-component steps. Do not append incompatible states to old enums. |
| `nfc/tag-writes.ts:startWrite`, `tag-write-commit.ts:completeWrite`, `program.ts:startProgram`, `tag-job-start.ts:startRekeyJob` | Keep the 120-second write hold separate from secure programming. Preserve proof of keying, recovery of a torn change, authorized transport and targeting of the original tag on rekey. | Add digest, step, epoch, selected application, current key version and observed result to the new job, without persisting session secrets. |
| `nfc/program-resume.ts:{probeProgram,reauthProgram,abortProgram}`, `program-prove.ts:verifyProof`, `program-commit.ts:resultProgram` | Require anchored read-back or a fresh proof before completion. | Extend proof types with issuer-verified job status, public-key possession, protected file digest and manifest component confirmation. |
| `nfc/tags-assign.ts:assignTag`, `tags-rebind.ts:changeBinding`, `tags-retire.ts:retireTags`, `lent-window.ts` | Existing tag assignment, time windows and retirement | New versioned bindings and independent carrier, component, credential and assignment states. No user-wide grant based solely on scanning a card. |

Use the existing `nfc_tag_jobs`, `nfc_tag_programs`, `nfc_tag_keying`, `nfc_tag_writes`, `tag_enrollments`, `nfc_tag_device_caps` and `tag_bindings` for their own workflows. The shared desk and native shell can display several job types, each with its own validator. On the supplied checkout some later paths do not exist. See the source comparison in [existing system](#03-what-the-platform-implements-today).

### Stock and custody

```mermaid
stateDiagram-v2
  [*] --> Ordered
  Ordered --> Received: lot and manifest checked
  Received --> Commissioning: custody recorded
  Commissioning --> Stock: all required proofs accepted
  Commissioning --> Quarantined: partial or inconsistent
  Quarantined --> Commissioning: authorized recovery
  Stock --> Claiming: one job reserves carrier
  Claiming --> Assigned: owner and carrier verified
  Assigned --> Active: required bindings enabled
  Active --> Suspended: incident or loss
  Suspended --> Active: authorized revalidation
  Active --> Returning: temporary loan ends
  Returning --> Commissioning: keys erased and units settled
  Suspended --> Retired: replaced or destroyed
  Quarantined --> Retired: evidence unavailable
  Active --> Retired: end of service
  Retired --> [*]
```

1. **Order.** Approve a signed configuration and bill of materials, key control, lifecycle, sample transcript, source traceability, secure delivery, rejected-stock handling and permitted artwork. [Procurement](#35-procurement-and-product-acceptance) defines the evidence. A change in mask, antenna, middleware or applet version creates a new qualification lot.
2. **Receive.** Reconcile serial ranges, signed manifest, count, tamper evidence, lot and chain of custody. Generate opaque internal inventory IDs. Keep any manufacturer serial restricted. Verify authenticity evidence available on that product, plus proof of correct configuration. Sample destructive and nondestructive tests on segregated stock. Do not release unexplained overage, shortages or duplicated records.
3. **Commission.** In an isolated fixture under two-person issuance controls, load approved signed code, configure interfaces, change transport keys, initialize issuer domains, create reserved native applications and pin the management identity. HSM verifies receipts and transition away from default custody. A one-use per-carrier claim credential is separate from all service keys. Lock forbidden management modes. Validate memory, contact and RF routes, failed and interrupted job recovery, and the association of [dual components](#13-combined-java-card-and-desfire-credentials).
4. **Store.** Stock has no live service grant, preloaded spendable amount, reusable activation URL or public person ID. Keep unopened inventory and activation material separately controlled. Inventory movements are individual or manifest-scoped audit events. Plain Basic stock has no chip-based claim proof.
5. **Release.** Reserve one carrier to an authenticated fulfillment, pickup or temporary-issue order. Send a separate single-use handover code or use attended verification. A printed serial can locate an order but cannot authorize a claim. Reconcile every discarded or returned item.

### Operation matrix

`C` indicates a qualified, supported execution path, `Q` requires specific RF, vendor or product qualification, `R` relays an online protected operation and `—` means excluded from this design. None of the proposed smart-card operations is certified on a PassBook device yet.

| Operation | iPhone | Android | ACR1555U via approved host | Other RF PC/SC | Contact ID-1 | Required authority |
| --- | --- | --- | --- | --- | --- | --- |
| Inspect and assign existing Basic or prepared TrueTag | C | C | Q | Q | — | Paired staff, or scoped online user claim with extra handover evidence |
| NDEF write and read-back | Q | Q | Q | Q | — | Named write job, exact tag type and lock policy |
| NTAG 424 secure keying or rekey | R | R | R | R | — | Existing authorized transport and verified program support. Restrict initial keying to supervised stock. |
| Establish ISD and load CAP | — | — | — | — | C | Bureau and HSM, approved GP management and contact station |
| Initialize PICC, DAM or SAM | — | — | Q | Q | SAM fixture only | Bureau tooling, HSM and authorized chip management rights |
| Claim an installed Java credential | R | R | R | R | C | Authenticated holder or authorized issuer and trusted claim component |
| Issue audience key and grant | R | R | R | R | C | Issuer-authorized protected management session |
| Add or update native application | Q | Q | Q | Q | — | Issuer HSM relay or managed SAM under exact product policy |
| Add online-only pass or saved method | C | C | — | — | — | Account portal and hosted provider. No card write. |
| Allocate prepaid value | Q | Q | Q | Q | C | Financial issuer and assessed terminal or approved app with online HSM. No unreviewed relay. |
| PIV issuance, PIN reset or certificate update | — | — | — | — | C | Approved issuer station. Standard contactless VCI does not provide these administrative operations. A permitted change with a known PIN is different. |
| Disable, reclaim and destroy old keys | Q | Q | Q | Q | C | Issuer jobs. Absence of card allows logical revocation only. |

RF support never implies that a bridge forwards management APDUs. The proposed relay requires enforced sequencing, response verification and a proven transport budget. An unqualified phone can still initiate a request and identify a desk for completion. The SAM slot of the ACR1555U cannot take a customer's full-size contact card.

### Claim and add a service

```mermaid
sequenceDiagram
  participant H as Holder or issuer clerk
  participant B as Broker
  participant K as Issuer HSM service
  participant N as Trusted native reader
  participant C as Installed credential
  H->>B: Authenticate, choose issuer and approve scope
  B->>B: Reserve inventory, binding and job revision
  B-->>N: Signed target and single-use job lease
  N->>C: Select authorized component
  N->>K: Relay initial card proof and job ID
  K->>B: Check job, actor, target and required permissions
  K->>C: Protected commands relayed by native host
  C-->>K: Key proof, staged digest and activation receipt
  K-->>B: Verified component outcome
  B->>B: Guarded activation and audit
  B-->>H: Active scope or specific incomplete step
```

**Holder phone.** Sign in with fresh authentication, scan the private fulfillment code, review who will recognize the card and select one pass or a named set of benefits. The code resolves a pending order. The fresh authenticated job selects the preinstalled claim component without a public inventory directory. For Java use an issuer-only enrollment audience slot and pre-pinned attestation key or verified bureau key record. Budget one extra audience slot on unclaimed stock and reclaim it on handover or count it inside the chosen class. A signed holder enrollment or recovery request plus issuer authorization is required for all later administrations. For DESFire use the precreated issuer application and prove the scoped protected record. With Basic, require independent account and delivery evidence. With TrueTag verify a fresh SUN read. Neither UID nor possession of a found claim code authenticates the owner.

The helper displays “Hold card here”, then progress through verify, save and check. Keep private data off the staff display. On iPhone choose the exact eligible AIDs and use the [qualified Core NFC route](#15-ios-reader-integration). On Android arm one [reader-mode operation](#16-android-reader-integration). If the management channel cannot be completed during a hold, stop at a verified job boundary and prompt for a fresh tap. Do not repeat the write on an unknown result. For PC/SC use the [authenticated host](#17-desktop-pcsc-and-the-acr1555u), a selected slot and exclusive card lease.

**Issuer clerk.** An administrator targets a named scanner, issuer, pass, binding type and quantity. Pairing, live shift, scanner role, requester and acceptance checks apply independently. The holder proves account control or presents the approved guest handover. A manager authorizes reassignment or a wider scope. A receiving terminal confirms counts and stock identity. A switch of reader or actor cancels the old lease and requires explicit takeover with the latest digest. Staff cannot widen a pass-specific job.

**Protected update.** Prefer an issuer-owned remote secure-channel endpoint. The host authenticates to the service, checks the signed job, obtains a per-step relay authorization and transfers only its expected opaque APDUs to the selected application. The HSM-backed service validates the card's authenticated responses, secure messaging state and receipt before releasing the next instruction. Require end-to-end management integrity, confidentiality and response authentication. Never release long-lived issuer keys to the phone. Test the full multi-command sequence, fragment length, latency and re-entry with the exact domain. [A commercial configuration](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) documents specific secure channel limitations. A generic SCP03 checkbox does not qualify a mobile job.

For Java generate a fresh audience key and prove possession, sign the scoped credential, stage it under the target generation, verify and activate. For native DESFire allocate only under an issuer agreement and quota, authenticate the correct key set, write protected files, commit, read back and test the exact role. For dual cards require pre-established component association. An issuer can activate its component alone if the carrier was fully commissioned and the other component is independent. Never add a second chip to a carrier record based only on a second phone tap.

**Activation ordering.** Stage with no offline rights and keep scanners unaware of pending references. The issuer verifies component proof, rechecks the assignment and tenant epochs, then commits the binding in the authoritative database. Only after this decision issue usable offline grants. For a grant that itself activates on card, reserve the units first and block competing writers. If backend acknowledgment is missing the card may already control them. Use [exclusive allocation recovery](#20-offline-authority-and-reconciliation). No global atomic operation spans the three systems.

### Lifecycle decisions

| Trigger | Required sequence and result |
| --- | --- |
| Another pass in the same program | Re-evaluate binding consent. A dynamic scoped subscription can include it without a write. Otherwise request approval. Issuing an offline right is a separate bounded job. |
| Another organization | Show its separate terms, create a new pairwise subject, audience keys and issuer binding, check space and controller acceptance. No directory of existing organizations disclosed. |
| Funding method | Use [hosted setup](#25-paying-a-participating-merchant-by-reference) in the private account surface. Adding or changing one does not require rewriting the card. |
| Renewal or entitlement change | Publish new terms and validity under the current issuer. Increment selection revision. Reissue expiring grants before cutoff. Freeze and settle any affected exclusive state before replacing it. |
| Suspension or revocation | Suspend reversibly or revoke terminally at credential, binding, issuer or carrier scope. Increment deny series and invalidate outstanding intents. Push signed updates, record per-controller receipt and remaining exposure. Restore only after revalidation and a new generation when needed. |
| Remove an issuer | Disable new decisions, settle leases, outstanding value and disputes, retire its keys and rights, delete its application only where independent, retain required evidence and erase private links when allowed. No bulk card format. |
| Loan or temporary guest | Issue a separate time-bounded nonfinancial assignment or right with sponsor, return time and approved resources. Never lend the personal signing, recovery, staff login or payment key. Prefer dedicated loan stock. |
| Return | Stop access locally, close open visits and reconcile equipment, allocations and keys. Confirm erase, regenerate trust and prove clean stock in a controlled fixture. Retire non-erasable stock. |
| Transfer a pass | Use `holders/service-operations.ts:changeHolder` and `passes/credential-transfer.ts`. Fence the selected right and old evidence across every channel, then issue to the new subject. Existing customer, membership, payment, signing and holder delegations do not transfer. |
| Change carrier owner | Recover the physical item. Disable all descendants, settle, erase and fully recommission with new identifiers. No administrative reassignment of an active personalized body. If irreversible correlation or unknown partner state remains, replace. |
| Lost or stolen | Accept authenticated report or emergency suspension, fan out to issuers, partner systems, payment express grants, CA and enrolled authenticator services. Stop local authorities as they acknowledge. Show residual offline windows and restricted funds. |
| Replace | Independently reverify the holder. Issue a fresh physical carrier with new component and audience keys. Move eligible nonexclusive benefits under new generations. Keep unresolved prior allocations reserved. An absent card is not physically frozen until the issuer has authenticated proof. Preserve transfer tombstones, disable old auto-use and renew personal certificates separately. |
| Rotate or upgrade | Distribute trust first, stage signed successors, prove compatibility, freeze mutable work, collect receipts and re-personalize. Avoid destructive deletion until recoverability is established. Unsupported irreversible changes require replacement. |
| Retire and dispose | Reconcile policy, provider, signer and financial dependencies. Revoke, erase where supported, physically destroy chip and antenna under custody, record witnessed count and disposition. Retain minimal nonreusable tombstones. |

### Recovery decisions

Store one active job per targeted component with a monotonically increasing lease version. Each step has an operation ID, expected prior state, target state digest, generation, attempt history and protected proof reference. `pending → leased → staged → verified → activated → reconciled` is the normal path. `uncertain` and `quarantined` block reassignment. Cancellation relinquishes only steps proven not to have run.

- **RF loss after write.** Reauthenticate to the same component, query job status, compare observed key version, public point and image digest. If committed, finish the backend operation. If positively unchanged, retry the same step. On ambiguity, lock and escalate. Never alternate credentials blindly after a possible key change.
- **Only one dual component answers.** During manufacture quarantine the whole item. Match both proofs to the original fixture manifest before releasing it. During later isolated service maintenance, block the affected component, keep unrelated services only when association and common controller remain trusted.
- **Card ready, database commit failed.** Hold the staged component, allow only management recovery and resume under the current job owner. If a usable grant already exists, mark exposure active and deny competing allocations. If database active but expected card proof missing, suspend and resolve against the job journal.
- **No trusted recovery.** Fence the generation, account for possible offline use and replace. A factory reset never counts as evidence of settlement.

---

## 20. Offline authority and reconciliation

**Decision.** Issue signed eligibility facts for repeatable benefits. Assign a single writer or disjoint budgets for conserved effects. A venue with local connectivity should run one local authority for the event. An isolated verifier must either hold an exclusive allocation, update an approved secure card, decide a nonexclusive fact or explicitly record an at-risk admission. Otherwise stop.

### Three modes of operation

| Mode | Who can decide and commit | What happens if connectivity changes |
| --- | --- | --- |
| Internet | The owning service uses a guarded write, unless the right is already delegated. A connected reader still consults the venue, controller or card when one of those owns the right. | A timeout after submission produces an unknown result. Recover the original transaction at its writer. No independent offline retry. |
| Local network only | Paired readers authenticate to a pinned site authority under a signed, bounded delegation. One durable local database owns assigned tickets, stock, entry ceilings or wallet slices. A dedicated controller owns its ports. | Continue inside the allocation and freshness window. Losing the LAN disables those decisions on an isolated reader. No automatic promotion of a cached copy. |
| Fully isolated | The reader verifies locally under a signed policy. Only a local nonreplicated allocation, one qualified secure card, a dedicated controller or a pre-approved loss policy can settle the local effect. | Log before service and drain when connectivity returns. Reconnection cannot turn an already made physical decision into a different historical fact. |

Two disconnected readers presented with copies of one unchanged valid ticket have exactly the observations they would have if each were the first reader. If both must accept in that case, both can admit. A signature, a clock, a later deduplication query or an immutable receipt cannot distinguish the cases. The same argument applies to spending, exact headcount and universal anti-passback. Use a single writer or pre-partition authority, as in [O'Neil's escrow transactions](https://cs.umb.edu/~poneil/EscrowTM.pdf) and [Bailis et al. on coordination and invariants](https://sites.cs.ucsb.edu/~rich/class/cs293b-cloud/papers/bailis-avoidance.pdf).

### Evidence by carrier

These are the proposed capabilities. The [existing scanner](#03-what-the-platform-implements-today) stops raw NFC offline. Its code list, sealing and batch reconciliation remain a compatibility path for the eligible entry-only setups.

| Profile | Card carries | Reader or controller needs | What a disconnected proof establishes |
| --- | --- | --- | --- |
| Basic | Stable identifier, optionally a signed static record | Signed list indexed by a site-scoped token, secure local storage and matching capability | Association with listed content only. No proof of original silicon or freshness. A copied identifier can win an exclusive right. |
| TrueTag | Dynamically authenticated SUN URI and increasing counter | Qualified local verifier with HSM/SAM-supported key policy, mapping, durable per-tag high-water mark and generation | Authenticated dynamic message newer than that verifier's record. No challenge binding or global freshness. Without this verifier stop secure use. A static signature alone does not upgrade it. |
| Java Card | Audience key, certificate, grants, optionally the exclusive mutable state and recovery journal | Public roots, permitted reader key in a secure device, scoped index and challenge source. Financial writes need the separately assessed terminal. | Fresh challenge proof from an audience key. A valid signed grant proves terms. Only a successful exclusive change proves consumption. No symmetric issuer key on the reader. |
| DESFire | Protected facts, unique role keys, optional Value and record files | Qualified terminal with local SAM or authorized equivalent secure controller and per-issuer application profile | Successful mutual authentication and file access. Depending on profile, a protected local commit plus evidence for backend verification. An ordinary phone cannot verify this unaided offline. |
| Dual | One or both of the preceding card structures | The required verifier for the selected component | Exactly that component's proof. No inference from the other component. |
| Barcode, QR or wallet | Existing code or independently verified wallet evidence | Existing sealed queue and eligible list or approved new delegated verifier | Preserve actual channel assurance. A cached hash or static wallet barcode is not a live device challenge. |

For legacy offline identifiers use a short-lived **per-bundle** lookup index over normalized input under a device or venue key, prepared during trusted enrollment or a refresh with authorized source material. Current HMAC-only tag references do not allow reconstructing a UID. If no safe way exists to build the projection from a fresh enrollment, re-present the tag for consented enrollment or leave it online. Never distribute the global tag digest secret or silently create a plaintext UID warehouse. For SUN, require access to the exact deployed keyset model including tenant-supplied keys. No off-platform key export merely to support offline service.

### Capability matrix

This table covers **internet-down** use. A cell is the strongest permitted mode subject to all its qualifiers. `Local` means a reachable delegated venue or controller with the right assigned. `Isolated` means the verifier itself has a complete grant or exclusive state. `Risk` is a separately opted-in operational loss, never a guarantee. A dash refuses this carrier as the required proof. A dual card selects the named single component. Every financial and high-risk cell also requires its own consent and terminal policy.

| Service | Basic | TrueTag with local verifier | Java Card | DESFire with SAM | Dual |
| --- | --- | --- | --- | --- | --- |
| Low-risk membership, library, loyalty identification | Isolated list, risk | Isolated | Isolated | Isolated | Either |
| Season or multi-day eligibility, public gym | Isolated list, risk | Isolated | Isolated | Isolated | Either |
| Exact one-use event, reserved seat, guest or experience | Local plus holder check for low-risk ticket | Local, supervised | Local or exclusive card/reader | Local or qualified unit/reader | Assigned side only |
| Supervised low-risk general admission without a conservation guarantee | Risk, staff review | Risk | Risk unless allocated | Risk unless allocated | Same as selected side |
| Group, exact capacity, re-entry, checkout | Local low-risk and second check | Local | Local, or partition both gate and capacity | Same with qualified application | Assigned side |
| Rentals, library checkout or meal units | Local plus holder check | Local | Local or exclusive units and stock | Local or protected units and stock | Assigned side |
| Punch, gift benefit or loyalty mutation without cash value | Local supervised | Local | Local or exclusive units | Local or protected units | Assigned side |
| Ordinary staff door, low-risk hotel or locker | — | — | Local controller or authorized standalone lock | Local controller or authorized standalone lock | Commissioned side |
| Restricted room, VIP or security-sensitive zone | — | — | — | — | — |
| Exact anti-passback or real-time occupancy | Local for public low-risk entry | Local if permitted | Local | Local | Local |
| Monthly transit or concession | — | Operator risk only | Isolated | Isolated | Contracted side |
| Stored rides, distance journey with hard debit | — | — | Assigned service state or qualified transit app | Operator-approved travel application | Assigned side |
| Account-based deferred transit | — | Operator risk only | Risk, capped | Risk, capped | Contracted side |
| Monetary gift, meal, shared or closed-loop balance | — | — as sole spend proof | Local exclusive allocation or isolated purse | Local exclusive allocation with consent | Local or Java purse only |
| Linked method purchase | — | — | Local prepaid, purse or capped merchant credit | Local prepaid or capped merchant credit | One authorized source |
| New issuer enrollment, funding agreement or bank authorization | — | — | — | — | — |
| Verified attribute or age threshold | — | — | Isolated pre-consented signed claim | — in this profile | Java |
| Authentication to a local relying party | — | — | Qualified independent authenticator | — for general login | Authenticator only |
| Personal document signing | — | — | Separate approved signing app and client | — | Qualified signing side |
| Account recovery, transfer, refund, replacement or change of trust root | — | — | — | — | — |

A strict isolated ticket needs a challenge credential and one writer. The proposed DESFire profile has one mutable right per application. It cannot consume two independently numbered seats as one group write. Use the venue for those groups. Re-entry also needs authoritative presence or an exclusive permitted return token.

A holder can report loss locally or receive a pending refund receipt while disconnected. No global reissue or credit occurs. An online-only sale may use any legacy medium as a lookup followed by independent authenticated customer approval. A separate authenticator can satisfy a higher policy in a new explicit flow. An unknown or failed secure credential is never converted into that lookup.

### Time and loss policy

Proposed maximum elapsed time since the oldest required policy, time or revocation refresh. Each tenant can tighten it. Apply the minimum of this ceiling, permit, grant, membership term, booking, shift, trust-anchor status, local storage capacity and legal or contractual conditions. A delegated site cannot extend upstream freshness by re-signing an old list.

| Decision | Proposed maximum and authority | Additional limit and owner of residual exposure |
| --- | --- | --- |
| Public membership, low-risk gym, eligibility and nonfinancial loyalty | 24 h, trusted reader time | Organization accepts stale cancellation and identifier substitution for its low tier |
| One event, guest, experience, group, capacity and ordinary event zone entry | 8 h or end of session | Organizer owns stale cancellations. Strict admission consumes allocated ticket and capacity. Explicit risk mode limited per gate and event. |
| Rental, finite benefit, stock | 4 h, site or allocated stock controller | Operator owns asset loss. Stop high-value loans without current holder confirmation. |
| Staff and ordinary controlled entry | 15 min, controller | Building operator accepts the documented revocation lag. Isolate failed ports. |
| High-security entry | Connected authority, deny-list age ≤60 s | No isolated entry. Separate local life-safety and emergency rules. |
| Hotel or low-risk locker | 12 h or earlier checkout or return | Property controls shorter time and immediate local disable |
| Monthly or card-based transit | 24 h, approved validator | Operator accepts term and concession changes in that interval |
| Deferred account transit | 4 h, route and device caps | Carrier accepts uncollectible fares and missing taps |
| Reserved monetary spending | 4 h, approved terminal | Wallet operator and merchant agreement cap offline exposure. A fully reserved unit still carries fraud and service-delivery risk. |
| Deferred linked collection | 1 h, explicit merchant policy | Merchant cap per terminal and sale, see [payments](#25-paying-a-participating-merchant-by-reference). No fresh bank authority. |
| Pre-consented attribute | 1 h, trusted verifier | Relying party accepts stale claim status only for named low-risk use |
| Optional login or signing | Relying party's cached status window, at most 4 h for local login in this design | Signature bytes can be created without a current status check. Do not assert current trust or trusted signing time. |
| Existing code list | Current maximum 24 h and existing restrictions | Preserve existing behavior separately. New event policy uses the shorter ceiling. |

Use a signed time anchor bound to the device key, challenge, monotonic reading, boot identifier and maximum drift. Estimate the earliest and latest possible time. Require the entire interval inside the permitted window. Anchor to elapsed monotonic time with documented oscillator error, never the editable display clock. For example, an initial ±2 s error and a measured bound of 100 ppm contribute ±10.64 s after 24 h. An unknown reboot, clock rollback, lost anchor or state restored from backup disables time-sensitive offline decisions until authenticated refresh, unless a qualified tamper-resistant persistent clock and anti-rollback state survive. A passive card does not acquire a trusted clock by receiving a timestamp.

### Delegation and the return of authority

A signed manifest names issuer, organization, mode, installation, actor requirements, site, session, policy and reader-key epochs, minimum reader build, clock bounds, profiles, effects, allocation IDs, generation, start, expiry, ordered partition, limits and revocation series. Include exact snapshot revision, counts, per-chunk digests, completeness by resource and product class, and the predecessor of each delta. Apply to an inactive snapshot. Verify signatures, monotonic version and integrity of all pages before switching atomically. A missing delta requires a full snapshot. Refuse an unsupported critical field. Keep a restrictive emergency local deny overlay across refresh.

```mermaid
stateDiagram-v2
  [*] --> Available
  Available --> Reserved: remove from old spendable pool
  Reserved --> Active: assignee confirms grant
  Reserved --> Uncertain: activation response lost
  Active --> Draining: close or expiry
  Draining --> Reconciled: frozen final state and complete receipts
  Reconciled --> Available: release proved residual in new generation
  Draining --> Uncertain: writer lost or records missing
  Uncertain --> Draining: authenticated writer recovered
  Uncertain --> ClosedLoss: funded exception with exposure retained
  ClosedLoss --> [*]
```

1. In a single owning-database transaction, lock the unit by a compare-and-set on current version and available quantity, increment the authority generation, remove it from every eligible writer and publish a pending assignment. In a multi-channel system this includes barcode, Wallet, pass API, physical credential and manual adjustment. For legacy code lists, stop new list and unverified-entry issuance for that scope, fence every live and batch action, positively disarm all old gates and reconcile prior local decisions including kiosk queues. Expiry alone cannot prove that no admission occurred before expiry. Quarantine ambiguous units or select a new unused occurrence. Late conflicting evidence enters adjudication without issuing a second right.
2. Deliver an idempotent, uniquely targeted grant to one site, terminal or protected slot. The recipient persists it and proves activation. During an uncertain delivery assume it could already be active. Neither a timeout nor a currently empty target proves the old authorization is unusable. Require proof of nondelivery before release or a signed, persistent cancellation that advances the target’s generation floor and invalidates earlier sessions. Activation cannot be repeated for a different recipient under the same reservation.
3. During delegation, only that writer changes the unit. A site leader uses a single durable store and no disconnected standby writer. If availability justifies a cluster, require quorum and fencing at storage, with minority writes disabled. A cold spare needs the current journal and positive exclusion of the old writer. Internet reachability alone conveys no right to bypass it.
4. End use with a signed freeze, final generation, last sequence, resulting quantity and journal digest. Import all outstanding receipts and attest the terminal cannot restart that generation. The owning service verifies the arithmetic and releases the residual under a new generation. A card-side freeze requires a protected operation on that card. A signed management request sent to a missing card does not freeze it.
5. If a device never returns, expired readers may have stopped accepting new actions, yet prior transactions can still be in flight. Hold the entire unproved residual as exposure. Only a separately funded replacement, insured loss, documented contractual finality or eventual proof can resolve it. Never reissue the same value solely because a lease timed out. [Stored value](#24-stored-value-allocations-and-settlement) gives the accounting.

Use a controller within the physical venue for access, stock or passage sensors even when Internet is available. Issue nonoverlapping capacity budgets per disconnected entrance only when unused capacity can be stranded. A remote gate cannot assume another gate's exit created room in its budget. No universal capacity assertion follows from a card changing state by itself.

### Durable local sequence

```mermaid
sequenceDiagram
  participant R as Reader
  participant J as Local journal
  participant C as Card
  participant S as Importer
  R->>J: Persist approved intent and pre-state
  R->>C: Execute once against expected counter
  C->>C: Commit balance, counter and recoverable effect
  C--xR: Response lost
  R->>J: Keep pending, inhibit a second sale
  R->>C: New authenticated session, STATUS for original ID
  C-->>R: Original receipt and fresh proof
  R->>J: Commit decision and receipt
  R->>S: Upload signed evidence
  S->>S: Verify authority, order and unique posting
  S-->>R: Durable disposition and contiguous checkpoint
  R->>C: On next authorized contact, relay signed ACK
```

- **Preparation.** Use a native encrypted journal, an installation key in protected hardware, crash-consistent writes, a monotonic reader sequence and a protected last acknowledged checkpoint. Persist the pre-state, approval reference, intent bytes and request hash before issuing a possibly committing command. If the journal, clock, credential, storage quota or key health check fails, stop. For SQLite qualify WAL with FULL synchronous behavior, file protection, filesystem barriers, power interruption, backup exclusion and checkpoint recovery on the actual device. [SQLite durability rules](https://www.sqlite.org/pragma.html#pragma_synchronous) explain the storage assumption. A browser cache alone is unsuitable for monetary or physical actuation guarantees.
- **Local effects.** For a reader-owned partition, update authority balance, local gate or stock and store the signed result and outbox in one local transaction. For a card commit, persist the result before displaying success. Bind the service delivery attempt to the decision ID, record actual sensor or staff confirmation separately, and never double-open after a reboot. Flag admission without passage as an exception. Suppress automatic relay retries.
- **Evidence.** A signed device envelope carries transaction ID, issuer and mode, profile, actor reference, terminal epoch/sequence, policy and snapshot IDs, generation, right or allocation, expected and resulting counters, intent and effect digests, decision and reason, time interval, action receipt, local delivery state and previous journal digest. Seal sensitive fields to the importer using approved recipient encryption. Store only necessary retained evidence. A hash chain exposes gaps when anchored externally. A wholly lost isolated tail may be unknowable.
- **Startup.** Validate storage key, signature chain, high-water mark, pending operations, time basis and current snapshot before arming RF. A normal app restart with intact durable state can resume. A new device cannot bootstrap trust offline. A rollback, missing terminal counter or cloned database quarantines the installation. On lost-reader report revoke credentials and permits, block fresh delegations and preserve a separate authenticated recovery intake for old evidence.
- **Outage.** A card with a full journal stops consuming. It may still prove unaffected nonexclusive facts. A disconnected reader at its quota stops admitting or selling. A depleted budget cannot borrow another terminal's allowance. Alert before either limit. A replacement operator signs in independently within the same delegated scope.

### Import rules

1. The scanner uploads bounded batches under [the versioned API](#34-api-bridge-and-event-contracts). Validate the envelope and issuer-signed allocation, key and actor epochs **as of the recorded decision**, plus the current submitter's right to import. A current loss report can require manual adjudication. It must not erase a real prior obligation. Preserve the raw signed envelope until adjudication. Do not feed a committed debit or entry back through today's live action route.
2. Store the receipt and a durable state of received, pending gap, accepted, duplicate, rejected or disputed. Enforce both transaction semantic identity and uniqueness of authority generation and effect counter. A repeated digest returns the original disposition. A different digest at either identity quarantines the stream and creates an incident. A reader sequence orders only that reader's own observations.
3. Verify strictly contiguous effect counters per [defined stream](#11-card-data-formats-and-interoperability-vectors). Two service rights consumed together have one parent counter and two dependent effects. Never require contiguity independently per right. If effect 9 arrives before 8, retain 9, request 8, withhold settlement and keep acknowledgement at 7. Validate the resulting amount and supplied receipt for every transition. For a nonexclusive fact, late observations can be appended without inventing serial order. SUN's message counter can have natural gaps and must never be interpreted as a debit sequence.
4. Commit the verified projection, posting or gate and its outbox under one grant at the owning store. For an external ledger, retain import-pending until the owner returns an idempotent durable receipt. A crash after commit replays the result. Card and reader checkpoint acknowledgements are separate. A transport ACK for a batch never permits deletion of missing or unresolved entries.
5. Return per-item dispositions and signed contiguous acknowledgements. Evict local protected material only after durable acceptance or a final archived exception. A lost acknowledgement resends the same item. A delayed revocation conflict records the historic decision, affected unit, loss owner, user notification and compensating workflow. Never silently delete, backdate a live staff approval or charge a second source.

**Execution examples.** Gates East and West lose the LAN with no preallocation. East may still recognize the season member under the signed policy. Both must stop selling the last seat. A card with a single committed seat grant can enforce the seat once if the reader also has available capacity. A cloud QR scan cannot consume the delegated seat. If that card committed and the gate jammed, a supervisor reviews the same receipt and passage log. A second seat is never selected as recovery.

---

## 21. Admission, tickets and event state

**Decision.** Keep each independently transferable ticket as a pass. Use its scoped scan gate and presence. Represent reserved inventory, service-specific rights and offline assignment separately. For multi-gate venues put the decision authority at the venue for the whole session, even while the WAN works. Small connected events can keep the existing cloud writer.

### Current boundary

Paths are in `src/worker/modules/scan/` on [main](#03-what-the-platform-implements-today).

- `events-mutations.ts:{createEvent,updateEvent,archiveEvent,assignScanners}`, `events-validation.ts:{checkTemplates,checkWindow}` and `events.ts:commitEvent` validate templates, check-in capability, match values, mode and window. `0014_scan.sql` defines `scan_events` and `scan_event_templates`. Preserve the event's time zone, capacity, re-entry flag and release checks. `expected` is a cached count.
- `repo-gates.ts:GateKey` combines pass, action and scope. `scan_gates` has first-use and repeat semantics. `0022_scan_check_in.sql` adds `pass_check_in` and `scan_presence` with entry/exit state and prior state for undo. `repo-event-attendance.ts:liveEventPresenceSql` checks the winning scan and retention state. `capacityFullPredicate` accounts for retained history. Preserve these predicates and `act-check-in-grant.ts:openCheckInGrant`.
- `group.ts:actGroup` uses per-member keys and can return mixed results. `repo-group.ts:GROUP_MAX` is ten. A delivery bundle can span benefits. Never turn “two tickets” into permission to redeem the newest whole bundle. Keep that operation’s current explicit semantics.
- `session-zones.ts:sessionZoneChecks` excludes zones on an event session. `access.ts:planAccessReads` skips access reads for an event actor. `act-check-in.ts:commitCheckIn` can use a tracked place in place of admission. Do not expect event check-in alone to enforce a VIP area.

### Products and observations

| Service | Proposed record and decision |
| --- | --- |
| General admission | Independent pass and event right. Use a stable event action for all equivalent entry lanes. One first admission consumes the ticket. |
| Reserved seat | Add one seat reservation unique within event occurrence and section, row and seat. A product display alone cannot reserve it. Enforce at sales allocation, ticket issue, exchange and transfer. |
| Multi-use | A right has a fixed initial quantity, remaining count and generation. Only a successful qualifying first entry decrements. Exit and authorized re-entry never decrement. |
| Weekend badge | One badge and one event occurrence per controlled session or day. Resolve day boundaries using the published venue calendar including DST. For an overnight session use the performance ID through close. |
| Season membership | An unlimited, time- and location-scoped product can qualify across a list of performances. Issue a seat right separately for a reserved game. A season benefit does not automatically include guest or premium inventory. |
| Guest and group | Independent guest pass or sponsored unit tied to a present sponsor if required. Confirm number, beneficiary and seats. Every admitted person consumes a capacity place. |
| Workshop, hospitality, VIP | A separate scheduled service or area-specific right references the required main event. A session scoped to the physical zone checks both current event attendance and the requested privilege. Use [controller policy](#22-physical-access-control) for the actual door. |
| Refund, transfer or revoke | Fence selection and entry at the writer, wait for delegated units and outstanding passage decisions, then invalidate bindings, update the seat and advance the pass generation. See [lifecycle](#19-enrollment-issuance-and-end-of-life). |

A gate **authorizes** passage. A sensor or staff observation **records** passage. Keep an admission reservation counted against the hard ceiling until its passage is observed or an authorized exception positively determines non-use. The current scanner can record a successful entry on the tap. In a sensor-equipped deployment link that entry to a separate passage record. Keep operator displays distinct for admitted, physically observed, unresolved and exited. A turnstile jam, tailgate or emergency evacuation requires reconciliation. Never represent a scan-derived occupancy figure as an audited headcount.

#### Two tickets and one card

T1 and T2 are assigned to rink seats 12 and 13. Both are reachable through one subject. The reader requests this game and quantity two. Show both seats on the customer display. Confirmation fixes both pass IDs and revisions. At a single writer revalidate both pass states, seat claims, capacity for two, anti-passback, gate predicates and operator authority. Atomically reserve both, record one group ID with two immutable child results, then issue distinct one-time passage authorizations. With one place left, return an explicit quantity choice and consume neither. If only one person arrives, T1 can enter alone and T2 stays unused.

The proposed atomic path is a separate capability of the same check-in service, available only for a bounded group whose full predicates fit one commit. A card supports at most two rights in one service mutation and cannot also allocate independent door capacity. Reserve capacity first, hold during uncertainty, and release only with proof of non-use. Larger groups at one writer can use explicitly disclosed per-person results. Never offer an atomic guarantee from a loop over `act`.

#### Re-entry

- The event policy distinguishes once-ever arrivals from maximum simultaneous occupants. Publish both if required. A departure frees only an occupancy place. It cannot replenish a sold ticket, a guest allowance or a once-ever arrival.
- Scope an open visit by pass and occurrence. A duplicate in the same direction replays or reports already inside. An explicit exit closes the matching visit, including where commercial eligibility expired after entry. Always preserve the physical safety exit. A permitted return opens a new visit against the original admission with the current occupancy check.
- Route a holder with several open visits to an explicit person or seat choice for checkout. Do not infer departure order from the most recent scan. Without a current coordinated visit or exclusive return token, refuse strict re-entry and send to an attended reconciliation desk.

### Allocation by event type

| Venue condition | Model | Guarantee and sacrifice |
| --- | --- | --- |
| Connected counter, small event | Existing guarded check-in | Global gate and capacity at commit. A network outage stops this path. |
| Stadium with reliable local LAN | One delegated venue writer | All gates share ticket and presence state. All remote issue, transfer and refund channels respect the venue fence. |
| Disconnected assigned entrances | Partition ticket IDs **and** capacity per staffed reader | Once per assigned unit. Redirect the wrong lane. A failed reader can strand its allocation. |
| Isolated lanes with secure mutable media | Exclusive card state and independently reserved local capacity | Once per card-backed right. Every other copy, including QR, is fenced. A receipt helps recovery. It cannot consume the right by itself. |
| Low-value public gathering | Existing eligible code roster or an explicitly limited risk decision | Detect duplicates on one reader. Reconcile overlaps later. No guarantee of unique attendance across readers. Never bypass a safety cap. |

Example with 900 places and no coordination. East receives 400, West 350 and the desk 150. Each partition includes known tickets or independently enforceable card rights. If East fills and West has 80 spare, East cannot admit an extra person until a coordinated transfer retires West's allocation. At 100 at-risk entries per gate the worst-case number of at-risk decisions equals the sum of gate caps, even if every list was signed. Set limits from the organizer’s accepted exposure.

Add `event_seats`, `ticket_reservations` and `admission_passages` with [scoped constraints](#33-records-constraints-and-transaction-boundaries). Extend `repo-gates.ts`, `act-check-in-statements.ts`, `act-check-in-facts.ts` and `repo-event-attendance.ts` for remote-authority exclusions and separately verified delegated witnesses. Never manufacture a prior local observation as a new live scan. Test conflicting T1 scans, T2 alone, the last two capacity places, exit after refund, duplicate passage confirmation, joined and split partitions, stale guest sponsorship and renewal across local midnight.

---

## 22. Physical access control

**Decision.** Keep PassBook's access plans, zones and visit accounting. Authorize a physical opening at the site, under a signed policy bound to that opening. Install a local controller or integrate with the organization's existing physical access control system (PACS). A cloud check-in, successful card authentication and operation of a lock are three distinct outcomes.

### Source boundaries that change the design

The following applies to `06cb6d6fc1` and fetched main `0cea716cf5` unless noted. Paths beginning `scan/` refer to `src/worker/modules/scan/`.

| Current feature | Executable behavior | Design consequence |
| --- | --- | --- |
| Template access plan | `src/passkit/template/access/decide.ts` (`decide`, `grantFor`, `resolveGrants`, `guestUntil`) resolves plan and per-pass zones, the nearest matching ancestor before wildcard, suspension, start, guest expiry and hours. An empty scanner zone list can consider any permitted place. | Compile the same rules for an explicitly named opening. Reject missing plans, archived ancestors and unknown mappings. Require a valid paid-through or employment period independently. The guest-end check alone cannot enforce a non-guest contract. |
| Zones and sessions | `migrations/0073_scan_zones.sql` gives `scan_zones` to the organization across modes. `scanning_session_zones` changes raise `config_epoch`. `src/shared/contracts/scan-access.ts:ZoneIdsSchema` accepts up to eight distinct IDs. `scan/zones-tree.ts:MAX_ZONE_DEPTH` is three. | Pin one effective zone and direction per physical reader port. Scope all grants and hardware separately by mode. A Test session can drive only a simulator or isolated test fixture. |
| Event exception | `scan/session-zones.ts:sessionZoneChecks` rejects event-only sessions with zones. `scan/access.ts:planAccessReads` skips `actor.event`. `accessStop` substitutes unrestricted hours and zones for the event path and checks only the applicable hold conditions. | A convention check-in cannot validate a restricted backstage door. Use a separate zone session and authorization, optionally conditioned on current event admission. |
| Visits | `scan/access.ts:startsVisit` measures from visit start. The default gap is 120 minutes. For a nonzero gap a new visit requires elapsed time **greater than** the gap. `accessGateStop` checks cooldown and guest limits. `scan/repo-access.ts:writeAccessGate` owns the gate. `0083_access_visit_start.sql` added `scan_gates.visit_at`. | Keep visits, admission units and physical openings separate. A single sponsored guest admission needs an exclusive unit, even where repeated scans within one visit are allowed. |
| Occupancy | `scan/occupancy/admission.ts:planOccupancy` uses the session's **first tracked zone**, which can differ from a qualifying access zone. Auto direction follows the current row with a turnaround guard. `occupancy/rules.ts:entryPlan` and `exitPlan` handle ancestors and descendants. | A second tap on an entry reader must never manufacture an exit. Use separate inbound and outbound ports or an independent direction sensor. Keep separate attendance and measured passage records. |
| Commit | `scan/act-check-in.ts:commitCheckIn` and `act-check-in-statements.ts:addCheckInStatements` use granted writes, including `act-check-in-occupancy.ts:planOccupancyCommit`. The supplied checkout builds its grant in `act-check-in-success.ts`. Main extracts `act-check-in-grant.ts:openCheckInGrant` and distinguishes a hard capacity entry rule from a waivable gate. | Preserve existing online grant checks. A site with delegated authority imports an authenticated outcome. It cannot rerun the grant in the cloud and unlock again. |
| Offline | `scan/offline-policy.ts:offlineVerdict` excludes access manifests and zoned lists. `src/web/scan/machine/reduce-read.ts` refuses raw tags offline. | Existing rosters cannot authorize doors. Require an enrolled controller, protected state and the [delegation protocol](#20-offline-authority-and-reconciliation). |

### One door decision

1. A facility administrator maps a specific reader port to a controller, direction, zone, schedule, allowed audiences, policy version, minimum proof, second-factor rule and actuator. The commissioning operator confirms physical wiring at that door. A configuration change revokes earlier generations. A client-supplied zone never overrides this map.
2. The issuer provisions an audience credential and links the permitted employee, guest or membership right. For PassBook-native readers prefer the Java presentation application with a fresh challenge and approved reader permit. For a site using DESFire, use a site-owned application, diversified keys, authenticated messaging and an approved verifier or SAM. Use one side of a dual card. Basic and an unverified SUN URL cannot open an unattended secured door. A staffed, low-risk membership desk may accept them within the [profile rules](#06-physical-credential-profiles).
3. Read the minimum evidence required to find the local access binding. The reader validates the credential. The controller independently evaluates role, assignment, policy generation, protected time, current schedule, location, suspension, revocation, required factors, capacity and anti-passback. Refuse a missing fact. For higher-risk areas add an approved independent factor such as a local secure keypad or supervised identity check. An ordinary entry tap never selects personal PIV or signing keys.
4. The area's single writer serializes entry against the same access subject, even across different cards or phones. It records an authorization and reserves the passage, visit or guest unit before allowing one short controller action. If a single transaction covers multiple rights, all must be allocated to this writer. Otherwise decline or obtain a separately committed reservation before release.
5. The controller records relay request, actual release, sensor observations and passage separately. An actuation acknowledgment cannot prove entry. A turnstile with directional sensing can confirm passage. A plain door contact establishes only open or closed. Without reliable passage sensing, count grants conservatively for capacity and label the count accordingly.
6. On loss after a possible release, query the original operation and controller log. Do not pulse again automatically. A proven failure before release can cancel a reservation. An uncertain opening keeps its capacity reservation and any affected one-use unit pending reconciliation. Resolve a fault at the site with a logged exception and a compensating event.

**Anti-passback.** A soft rule raises a warning for inconsistent entry or exit. A hard rule serializes `outside → entry reserved → inside → exit reserved → outside` in one protected controller database. Record uncertainty as a blocked entry state and retain safe egress. Scope the subject key to this access area. Bind multiple approved media to the same key. A guest has a separate key and capacity unit. Two independent controllers without shared state cannot both guarantee hard anti-passback. Keep them in a common site authority, assign an exclusive route or stop affected entry. A partition of capacity alone cannot enforce person-level anti-passback.

**Occupancy.** Continue `scan_presence`, `scan_place_revs` and `scans` under `0022_scan_check_in.sql` and `0074_scan_occupancy.sql` for pass attendance. A place is `zone:<id>` or `event:<id>`. Keep due times, automatic exits and manager corrections distinct from sensed passage. `0096_hard_limit.sql` adds the hard-limit flag. An access controller applies stricter policy changes under a new generation. Stop issuing capacity reservations when a reduction would exceed the new limit. A dashboard with missing controller sequences is stale. Never use a pass count as the sole emergency headcount.

### Offline and revocation policy

These proposed ceilings apply to the age of **both** the last authenticated policy and deny-list update. Also enforce the earliest expiry of the credential, applicable grant, shift, booking or lease, trusted clock and delegation. A heartbeat alone cannot refresh that age. Validate schedules in the root zone's time zone, with the organization's configured fallback. Ship explicit UTC intervals for the authorized horizon, including holidays and daylight-saving transitions. Refuse a timed authorization if the full clock uncertainty interval is outside or overlaps a validity boundary.

| Service | Connected decision | Venue LAN without internet | Isolated controller |
| --- | --- | --- | --- |
| Ordinary office, staff or contractor entrance | Local controller checks current employment or sponsor, schedule and area. | Same authority, at most 15 minutes since authenticated updates. | Up to 15 minutes only if all required state is local. Cross-controller hard rules stop. |
| Public gym, season member | Validate paid-through term and location set. | Up to 24 hours for an explicitly low-risk membership service. Use the shorter controlled-door limit if that applies. | Up to 24 hours for local eligibility only. One-use guest admission needs exclusive state. No global visit or cross-site guarantee. |
| Restricted room, VIP or security-sensitive event zone | Online controller with current cloud revocation confirmation no older than 60 seconds and required factor. | Stop entry if required online status is unavailable. | No ingress authority. |
| Hotel or locker, low risk | Local controller checks the reservation or exclusive lease and room/locker status. | Up to 12 hours, never past checkout, return or a tighter site rule. | Same limit with independent trustworthy time and local revocation data. Only the owning controller may change a locker lease. |
| Temporary guest or ordinary event zone | Named invitation or badge, bounded sponsor where applicable, precise time, place and visits. | At most 8 hours, session end or the host area's shorter limit. A site writer can consume the issued guest unit. | No new sponsorship. Accept a previously issued unit only with local exclusivity and all presence conditions verifiable. |

On suspension, cancellation, role loss or card replacement, stop issuing grants, increment the binding generation, push a signed deny record, request controller acknowledgments and expire unacknowledged authority. Track each controller's last applied version. An isolated reader may admit a revoked credential until its authorized window ends. The facility accepts that exposure or requires online entry. High-risk changes warrant immediate on-site controls. A remotely disabled phone cannot erase an isolated lock's cache.

### Worked decisions

- **Rink A, staff.** A Java proof for A-staff reaches the protected-side controller at 06:20 local time during a 06:00–14:00 shift. A 06:10 policy and deny-list snapshot can still cover ordinary entry during a WAN outage. The controller reserves one staff passage and records the sensed result. At 06:25 the offline window has ended. A public season pass cannot substitute. Neither the membership, the rental package nor the concession balance changes.
- **Gym B, two locations.** A current recurring membership admits B's subject at location 2. A second device for the same member uses the same area key. A guest request consumes a distinct sponsored right and counts a second occupant. During a site split, each location can verify ordinary paid-through membership. If the operator sells a globally enforced one-visit product, a shared writer or exclusive allocation is mandatory.
- **Gym B, locker 17.** Assign one lease at the cabinet. Place an opaque lease handle in the designated protected B file only where required, verify it and mark the lease active. The local controller enforces the current generation. Opening reads the handle and proof without rewriting the card. Returning requires a confirmed closed compartment, then retirement of the lease. A failed erase leaves an unusable stale handle. A lost card requires supervised takeover and a new handle.
- **Convention D.** Weekend badge entry records event attendance. A separate D restricted-zone controller checks the authorized day, current admission, area grant and revocation. A paid workshop checks and consumes its own ticket. A contractor's credential might open a loading door only during setup with a sponsor present. An after-hours presentation has no automatic manager waiver.
- **Hotel.** The property management system assigns a room and authorized common areas. A contracted lock service issues a bounded mobile key or vendor application. A room move retires the first binding and confirms the old lock's update before promising exclusion. If a battery lock cannot refresh within the policy ceiling, limit the key to that window and require renewal, or retain the hotel's independently managed key service.

### Interoperability and safety

Authorize onboarding through the building owner, PACS administrator and integrator. Confirm the reader and controller models, firmware, credential format, bit width and supported application IDs. Identify the key custodian. Document who can configure the system, what the API license permits, how to enroll or disable a credential and how the controller handles faults. Prefer the existing site application under its own issuer. Provision a fresh site-scoped credential by agreement. Never import a badge number as proof or reproduce an unrelated badge. When a controller accepts only a card number, the reader must first verify the approved application and deliver a unique site reference over a protected channel. Record the corroborated partner assertion at its actual assurance level.

Use [SIA OSDP Secure Channel](https://www.securityindustry.org/industry-standards/open-supervised-device-protocol/) and the [reader/controller qualification](#18-dedicated-readers-and-controllers). OSDP secures the peripheral link. It supplies no card keys, upstream account federation or permission to operate a lock. For hospitality, [dormakaba Ambiance Cloud](https://www.dormakaba.com/us-en/offering/products/lodging-systems/access-management-systems/ambiance-cloud-access-management-software--dk_100100) documents RFID and mobile keys, PMS integration and vendor encoders. Validate the actual property and issuance contract before offering any shared-card support.

[Aliro 1.0](https://csa-iot.org/newsroom/introducing-aliro-1-0-a-unified-standard-to-transform-the-access-control-ecosystem/) was released on 26 February 2026. It defines an access credential and communications using NFC, user-initiated BLE or BLE with UWB. As of 26 December 2026, CSA lists the physical [Safetrust One Card](https://csa-iot.org/csa_product/safetrust-one-card/) firmware 1.0.23 certified 11 December and [Neural Sensor Keypad SA520/SA530](https://csa-iot.org/csa_product/neural-sensor-keypad/) firmware 1.57.1857 certified 9 December. A [CSA-listed hotel lock](https://csa-iot.org/csa_product/electronic-lock/) illustrates a separate NFC mobile-credential implementation.

Evaluate that certified card and reader family for participating sites. Require actual issuer enrollment rights, reader interoperability, vendor lifecycle integration and offline revocation evidence before deployment. Certification alone establishes neither PassBook CAP installation rights nor a licensed native DESFire environment on that card. A private signing certificate likewise confers no government access. Federal PIV integration requires the authority's trust and applicable [PACS authentication policy](https://csrc.nist.gov/pubs/sp/800/116/r1/final).

Safety controls stay local. Loss of reader power, tamper, invalid controller policy or a dead network stops software-authorized entry according to the approved door design. Emergency release, mechanical egress and fire-system overrides remain independent. A missed tap-out can be corrected without a valid entry credential. An expired pass must never become a physical exit barrier. See [US exit-route requirements](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.36) and the facility-specific review in [dedicated readers](#18-dedicated-readers-and-controllers).

### Proposed integration and record constraints

Keep `/api/v1/scan-zones`, `scan/routes-zones.ts`, `zones.ts`, `routes-occupancy.ts` and `routes-occupancy-console.ts` for existing management. Retain `src/shared/contracts/{scan-access,scan-occupancy}.ts` and `src/web/admin/scanning/zones/`. Add controller health, port assignment and pending revocations to the scanning admin. Require a privileged facility administrator and step-up for live commissioning, policy changes and exceptional reassignment. Preserve the restriction on staff overrides. No ordinary scan key or kiosk receives controller-management rights.

Add `src/shared/contracts/access-control.ts`, `src/worker/modules/access-control/{routes,service,policy,observations,leases,repo-controllers,repo-observations,repo-leases,jobs}.ts` and mount through `src/worker/app-routes-tenant.ts`. Register typed routes through `register` with strict Zod input, session or enrolled device authentication, mode, tenant, authority epoch and idempotency checks. Proposed `POST /api/v1/access-control/controllers` creates a pending installation. `GET /api/v1/access-control/controllers/{id}/policy` returns the signed scoped bundle and ordered revocation delta. `POST /api/v1/access-control/controllers/{id}/observations` accepts a signed, sequence-bounded batch and returns durable watermarks and missing ranges. A separate administrator-only lease service handles assignment and recovery under the cabinet's exclusive authority. There is no generic remote-unlock route.

Use the [database conventions](#33-records-constraints-and-transaction-boundaries). Each new table has `id TEXT PRIMARY KEY` (UUIDv7), `org_id TEXT NOT NULL REFERENCES orgs(id)`, `mode TEXT NOT NULL CHECK (mode IN ('test','live'))` and a unique parent key `(org_id, mode, id)`. In the table below, all FK, unique and index lists implicitly start with `(org_id, mode)`. Add matching parent unique indexes before using composite references. `scan_zones` is the explicit exception, referenced by `(org_id, zone_id)` against an added unique `(org_id, id)`. Use integer milliseconds, positive integer versions and non-null fields unless marked optional. Intervals are start-inclusive and end-exclusive. Retain historical generations by disabling or superseding rows.

| Table | Fields and dependencies | Required constraints and indexes |
| --- | --- | --- |
| `access_controllers` | `site_ref`, `external_ref`, `device_key_ref`, `state`, `generation`, `policy_version`, `deny_version`, `applied_at` optional, `last_contiguous_seq` | Unique `(site_ref,external_ref)` and `(device_key_ref)`. State pending, active, suspended or retired. Sequence starts at zero. Index `(state,applied_at)`. Version regression is invalid. |
| `access_controller_ports` | `controller_id` FK, `reader_id` FK `credential_readers`, `port_ref`, `resource_ref`, `zone_id` FK, optional `session_id` FK `scanning_sessions`, `direction`, `generation`, `policy_digest`, optional `retired_at` | Unique `(controller_id,port_ref,generation)` and active unique `(controller_id,port_ref)` and `(reader_id)` where `retired_at IS NULL`. Direction in or out. Unique `(controller_id,id)` for composite references. Index `(zone_id,retired_at)`. |
| `access_bindings` | `controller_id` FK, `binding_id` FK `credential_bindings`, `right_id` FK `service_rights`, local `subject_ref`, opaque `site_ref_digest`, `generation`, `valid_from`, `valid_until`, optional `disabled_at` | Unique `(controller_id,site_ref_digest)` for the life of that site reference. A reference represents one scoped right, which may authorize multiple ports. Unique `(controller_id,id)`. Index `(binding_id,disabled_at)` and `(controller_id,subject_ref)`. Verify the credential and right share a beneficiary and audience. |
| `access_leases` | `controller_id` FK, `resource_ref`, `access_binding_id` FK under the same controller, `generation`, `valid_from`, `valid_until`, `state`, `revision` | Unique `(controller_id,resource_ref,generation)`. At most one active, reserving or returning lease per controller and resource using a partial unique index. Include a faulted lease in that exclusion until staff resolves custody. Index `(state,valid_until)`. |
| `access_observations` | `controller_id` FK and `generation`, `seq`, `port_id` FK, optional `access_binding_id` FK, optional `transaction_id` FK `credential_transactions`, `kind`, `observed_at`, `received_at`, `payload_digest`, `policy_version` | Append only. Unique `(controller_id,generation,seq)`. Composite port and binding FKs include controller. Index `(transaction_id,seq)` and `(port_id,observed_at)`. A sensor-only event can lack a transaction. A grant or release requires one. |

An installation manifest binds the site, controller, generation, port, reader, area, direction, allowed rights, holidays and explicit intervals. The policy publisher rechecks the entire map before delivery. Refuse overlapping assignments for one real actuator. Replacing the physical controller requires fencing its predecessor, transferring live leases and accounting for pending releases before the new writer activates. A stale controller may still function offline, so isolate it physically or wait for verifiable expiry.

Import a batch under one authority check. Authenticate the source, verify clock and generation evidence and deduplicate on controller sequence. Equal sequence with a different digest enters quarantine. Missing sequence N permits durable staging of N+1 but blocks the contiguous watermark and any dependent presence transition. Create or match the scoped credential transaction before linking effect observations. A passage is attributable once per transaction and authorized passage unit. Keep controller event, scan outcome and occupancy projection independently repairable. Schedule policy refresh, stale-controller alerts, receipt export and gap reconciliation through the existing jobs registry. Audit denial, policy changes and overrides while minimizing door-history retention.

#### Acceptance

Extend `scan/{access-flow,access-gate,access-commit,access-zones-admin,act-tap-out-guard}.test.ts` and `scan/occupancy/{occupancy-nesting,occupancy-races}.test.ts`. Require agreement between server and controller on holiday, overnight and repeated-hour boundaries, archived ancestors, empty zones, exact visit gap, expired guest, changed shift and first tracked zone. Race two cards for one person and two assignments to locker 17. Expect one eligible reservation per exclusive unit. Test policy rollback, out-of-order visits, a missing release acknowledgment and a room move while the first lock is offline. Verify loss of WAN, LAN, SAM, controller power and door contact on an isolated physical fixture with the site's authorized safety representative. No release after refusal and no duplicate actuation on replay.

---

## 23. Transit and fare collection

**Decision.** Build account-based ticketing for a PassBook-operated network. The operator's fare service joins validated taps, applies products, transfers and caps, and posts settlement. Use a protected card for rapid proof and, where needed, a strictly allocated count of rides. Contract a dedicated transit scheme when disconnected validators must maintain a monetary purse or open journey on the card. Retain the operator's application, keys, fare policy and certification when integrating with an existing network.

### Four distinct deployments

| Network | Medium and selection | Who accepts the journey and financial risk |
| --- | --- | --- |
| Private shuttle, resort or venue | Java presentation for a monthly or day right. A dedicated nonmonetary ride allocation can work on the qualified Java or DESFire service profile. A plain guest list is a separate staffed courtesy service. | Operator or venue owns the service, routes, allocations and stale eligibility exposure. No public transit interoperability claim. |
| PassBook-operated network | Scoped Java presentation or operator-specific native DESFire application. Validators receive a route, stop, direction, tariff version and acceptance policy. | Transport authority owns fare rules, account contracts, inspections and losses. One writer owns each journey or ride unit. PassBook supplies processing under contract. |
| Existing operator | Licensed media, agreed application and approved terminal integration. Provision the partner's credential under independent issuer control. | Existing operator or regional clearing entity decides acceptance, writes, transfers, settlement, debt and passenger appeals. Without approval offer authorized issuance or account linking only. |
| Open-loop bank card transit | Approved EMV contactless terminal, approved kernel and acquirer transit program. Select only through that acceptance stack. | Operator, acquirer, issuer and networks allocate risks under their agreements. A saved funding reference behind a PassBook tap cannot enter this model automatically. |

### Evidence and alternatives

Research checked **2026-12-26 UTC**. Architecture standards, fare descriptions and card products solve different parts of the problem.

| Evidence | What it establishes | PassBook choice |
| --- | --- | --- |
| [ISO 24014-1:2021](https://www.iso.org/standard/72507.html), published international standard, and [ISO/TR 21724-1:2020](https://www.iso.org/standard/71511.html), published technical report | Multi-operator fare-management architecture and an account-system role model with media-independent front ends. [ISO/AWI TR 24852](https://www.iso.org/standard/88219.html) is listed as an approved work item under development for account-based ticketing. | Separate product issuer, media issuer, transport operator, account manager, service provider and clearing roles. Do not require conformance to an unfinished report or infer a card wire protocol from an architecture standard. |
| [GTFS Fares](https://gtfs.org/getting-started/features/fares/) | Rider-facing media, products, rider categories, routes, time, areas and transfer rules. | Import supported timetable and public fare data as a reviewed input. Sign a separate operator tariff with executable pricing, inspection, missing-tap, risk and settlement rules. |
| [Calypso specifications](https://calypsonet.org/calypso-specifications/), [CNA handbook](https://calypsonet.org/wp-content/uploads/2025/11/Calypso-Handbook4B_JULY24_1709_DEF2.pdf) and [Prime overview](https://calypsonet.org/wp-content/uploads/2021/07/Calypso-Prime.pdf) | Prime, Light and Basic address different media needs. Calypso Secure Session covers mutual authentication and coordinated changes. Ratification addresses uncertain final responses. CNA specifies certification and licensing for the relevant products and manufacturers. | Prefer a licensed Prime-class product where the operator requires these functions. Evaluate an approved card, SAM and terminal stack together. [Eclipse Keyple's Java example](https://keyple.org/learn/build-your-first-app/java-app/) is an integration reference for card and SAM handling. It grants no operator keys or deployment approval. |
| [CIPURSE specifications](https://osptalliance.org/cipurse-specifications/) and [OSPT certification register](https://osptalliance.org/certified-products/) | ISO 14443 and ISO 7816-4 with AES-128. L covers limited use, S predefined multiple applications and T flexible applications with transaction management. A SAM specification and Java Card interfaces exist. Latest specifications have membership gates. The register lists an Infineon SLF 9630 SAM. | Use an approved T application when mandated by an operator, including commercial certification and its SAM. Verify actual SKU, lifecycle, available licenses and profiles. A historic listing alone gives no supply guarantee. |
| Miami-Dade [EASY media scope](https://www.miamidade.gov/Apps/ISD/StratProc/ProcurementNAS/pdf_Files/FutureSolicitations/EVN0029010__Smartcards_-_Future_Competitive_Posting_.pdf) and [fare-collection scope](https://www.miamidade.gov/Apps/ISD/StratProc/ProcurementNAS/pdf_Files/FutureSolicitations/FCA_Scope_of_Work_-_Future_Solicitations.pdf) | The procurement documents describe a reloadable DESFire EASY Card and separate disposable ticket stock. One names EV1 4K. The other mentions EV3 and EV2 in different contexts. | Use this as evidence of a DESFire fare architecture and generation-specific compatibility risk. Require current operator specifications for each media population before selecting hardware. Do not infer a single installed generation. |
| [Visa urban mobility models](https://rs.visa.com/content/dam/VCOM/global/visa-everywhere/documents/visa-transforming-urban-mobility-accessible.pdf) and [EMVCo testing](https://www.emvco.com/news-publications/what-are-emv-level-1-and-level-2-testing/) | Visa distinguishes known-fare acceptance and a mobility and transport transaction model supporting back-office fares, risk and debt handling. EMVCo defines separate device and kernel qualification. | Require the specific acquirer, scheme and operator approvals, end-to-end integration tests, applicable PCI controls and written limits for aggregation or delayed collection. Keep this outside proprietary card discovery. See [payments](#25-paying-a-participating-merchant-by-reference). |

**Seattle example.** [ORCA's product terms](https://www.myorca.com/en/terms-of-use/) describe period passes, E-purse and nontransferable reduced-fare categories. [Sound Transit](https://www.soundtransit.org/ride-with-us/know-before-you-go/transferring) requires a tap before boarding Link or a bus, with no tap-off there. A Sounder journey uses both ends and a missing tap-off can incur the highest fare from the origin. [ORCA announced regional bank-card Tap to Pay for 23 February 2026](https://info.myorca.com/news/tap-to-pay-press-release/). Its [acceptance rules](https://info.myorca.com/contactless/) limit those payments to adult fares on participating services and use the same card for two-hour transfer credit. A new PassBook card cannot become an ORCA card or bank credential by encoding an account number.

[TriMet's Hop](https://support.trimet.org/hc/en-us/articles/4417245113627-Paying-your-fare-with-a-contactless-credit-debit-card) is a useful comparison. Riders can earn day and month passes while still tapping the same medium for proof of travel. Therefore make the cap period, qualifying media, transfer credit, service-day boundary and inspection evidence explicit tariff parameters. Do not hard-code a city-specific rule.

### Transaction and authority model

1. **Provision.** Issue one pseudonymous travel medium per credential generation and operator federation. A rider can have several media. Store a concession category, scope and expiry with issuer proof, without the underlying income, disability or birth record. A monthly product specifies covered operators, zones, modes, service dates and any supplement. A concession for a named person cannot be loaned with the card.
2. **Arm.** The validator checks its reader permit, assigned vehicle or gate, direction, stop source, route, shift, service clock, signed tariff, station-to-zone map, trust roots, deny-list sequence, journal and risk allocation. Use an authenticated route feed or staffed correction under policy. A missing location disallows a distance fare unless the tariff expressly permits an alternate rule.
3. **Authenticate.** The validator derives `purpose=transit`, a specific action, audience and challenge. For operator C, select its [native application](#12-standalone-mifare-desfire), lab AID `0x504203` (wire `03 42 50`), on the qualified route. A local SAM opens file 00 under K1, authenticates the scoped K2 role and reads files 01–02. Validate the generation, products, concession, time, zone and policy. The same card's rink, gym and personal keys remain invisible to the validator.
4. **Select.** Apply the [common selector](#07-select-a-right-before-executing-an-action) to the complete operator product set. First cover the trip with a valid free or period right. Then apply an explicitly selected ride package or the pre-agreed fare source. A fallback to money requires the applicable fare agreement, known maximum exposure and a clear rule for uncovered travel. An incomplete product index, failed eligibility proof or ambiguous subsidy must never silently initiate a debit.
5. **Accept.** Record a unique tap intent before releasing a gate or mutating a card. The responsible writer commits a zero-cost journey, ride consumption, reservation or an explicitly deferred travel claim. Only a verified acceptance permits travel. Show “Pass accepted”, “1 ride used” or “Fare pending” as appropriate. Do not imply that a bank authorized an offline ride. A pending **card mutation** needs recovery before another attempt.
6. **Complete.** A flat-fare product closes on boarding. A distance service records origin and maximum exposure. A later, independently authenticated exit supplies the destination. The writer finalizes or adjusts the fare, releases unused reservations and records the resulting receipt. A new validator must never repeat the entry debit to identify the passenger.
7. **Inspect.** Read only the scoped media proof and applicable ride, month or journey evidence. Check a current local acceptance feed, delegated inspection snapshot or a scheme-approved portable receipt bound to that medium, time and service. A read-only account handle alone cannot prove a disconnected boarding. If inspection evidence cannot arrive, the operator must provide a signed portable proof, vehicle-local feed or a documented exception. Missing data routes to review. Do not create another boarding or debit.
8. **Reconcile.** Verify signed terminal sequence and tap digests, accept duplicates once, import late facts under the tariff effective at travel time and produce a new priced revision where needed. Correct earlier charges and operator shares through linked entries. Preserve the initial decision and all reasons.

### Where the journey lives

| Service | Internet available | Venue, depot or vehicle network only | Isolated validator |
| --- | --- | --- | --- |
| Monthly, time pass or concession | Check current right and proof. Record each boarding, even if free. | Signed facts and local revocations. | Up to 24 h with eligible proof, complete coverage and trusted time. The operator accepts bounded stale terms. |
| Allocated rides | Existing pass counter for a simple connected shuttle, or the designated ride writer. | Consume only the network's allocated units. | A single qualified card may debit a nonmonetary ride and retain a receipt. A disconnected copy of an account counter cannot. |
| Account-based flat or distance fare | Commit fare or reserve the contractual maximum at the owning account service. | A specifically delegated local wallet or ride allocation can provide a guarantee within its budget. Otherwise record an at-risk claim. | Up to 4 h for an expressly approved deferred service. Bound per-ride and aggregate terminal exposure. No synchronized global balance or cap guarantee. |
| Card-based journey | The transit application remains the writer even when connected. | An operator-approved SAM and terminal record the card's authoritative outcome. | Up to 24 h or the tighter instrument limit, with local tariff, revocation and receipt capacity. A financial allocation also observes its shorter spending limit. |
| Inspection | Query the approved journey, product and receipt. | Use the serving authority's signed feed and proof. | Check a scoped right or signed trip proof within the same service's validity. Otherwise report evidence unavailable. |
| Bank-card transit | Accept only under the contracted transit payment program. | Apply its approved terminal and risk rules. | No default permission. Network-approved deferral requires the exact scheme and acquirer terms. |

These are proposed maxima since the oldest required policy, deny-list and time refresh. Apply the [shorter applicable limits](#20-offline-authority-and-reconciliation). For example, an offline general prepaid allocation is limited to 4 h here, and deferred linked collection has its separate 1 h ceiling. No new bank authority is created during disconnection. Basic identifiers cannot prove transit eligibility. TrueTags require an approved local verifier and explicit operator risk for repeatable eligibility or deferred travel. Neither provides isolated monetary or hard ride-count enforcement. Java requires the enrolled verifier and public trust data. DESFire requires the authorized local key boundary. A dual card follows only the selected scheme.

**Account-based default.** A signed boarding record carries a scoped media reference, transaction ID, validator identity and generation, monotonic sequence, observed time and uncertainty, operation, operator, stop, line, vehicle run, tariff version, product evidence and any local reservation. No account balance is written to ordinary presentation media. A deferred claim consumes the terminal's risk budget by its maximum unpaid amount. A second disconnected terminal cannot see the first claim. Fund disjoint terminal limits whose sum is acceptable to the operator, including repeated use by one rider. Where the legal agreement requires a hard per-rider cap before service, connect to its writer or use the dedicated scheme. A deny list reduces future exposure after synchronization.

**Card-based exception.** A PassBook Java service unit uses `CONSUME` with its expected counter. A qualified native nonmonetary ride uses a separate mutable product, K4, files 03–05 and transaction evidence from 07. Recover a lost response from that same application's authenticated history. Stop on a full uncheckpointed log. The generic eight-record DESFire layout requires frequent checkpoints and cannot sustain an unlimited trip history. Do not treat a general DESFire Value file as a currency purse. The PassBook Java purse is separately purchase-scoped. Do not select it as a second operation during a transit tap.

For a network needing offline balance plus journey state, procure an independently assessed operator application implementing its own protected atomic transaction, approved SAM roles and recovery procedure. Keep a **single** card-authoritative allocation, open journey with origin and tariff, maximum reservation, sequence, transfers and unreported receipts in that scheme. Opening a trip atomically reserves or debits the agreed maximum. Closing consumes the reservation and restores the precise difference under the operator's rights. Deny an offline refund path that could load unrestricted value. If the entry receipt cannot be confirmed, recover the original transaction before another mutation. If the scheme cannot prove the needed final state, keep that amount unavailable pending reconciliation. A lost card never releases the unproved residual for a replacement. Existing operators may require their own medium even when the carrier supports several other applications.

#### Fare computation and settlement

Version the tariff and its test fixtures. Record the service time zone, service-day start, transfer anchor, maximum trip duration, origin and destination matrix, route exceptions, distance bands, time bands, concession formula, rounding, currency, excluded charges, missed-tap policy, dispute window, operator allocation basis and cap periods. Never use the server ingestion date as the service date. Preserve the original UTC instant, applicable local offset, service-day key and tariff version through daylight-saving changes.

1. Match covered products and any concession with explicit precedence. Use integral minor units and deterministic rounding. A stored ride is a nonmonetary unit and must be consumed only once. Respect a rider's selected product priority where two products would both be consumed.
2. Link taps by the same approved medium and generation. Store a separate, scoped fare-group reference for transfers and caps. Cross-device pooling requires an explicit operator contract and one account writer. A phone and a plastic card can share a funded account while representing separate travelers for fare rules.
3. Calculate the eligible fare. Under a highest-fare transfer rule, charge only the increase over the group's previous highest eligible fare. Track the uncapped eligible amount separately from actual charged amounts. Apply the remaining eligible daily and longer-period cap headroom, then add any permitted noncapped charges. Cap headroom never becomes negative.
4. Serialize pricing by fare group and affected periods. Reserve the maximum only if needed, subject to the remaining authorized exposure. Settle actual charges through the [ledger](#24-stored-value-allocations-and-settlement). Allocate operator shares under the agreed clearing schedule, including subsidies and transfer compensation. Require the sum of assigned minor units to match the distributable total. A reversal also adjusts prior settlement through an explicit subsequent item.

**Synthetic operator C.** One card represents a local monthly pass, a valid 50% concession on uncovered services and USD 10.00 in the travel account. All numbers below are illustrative cents. Operators C and E share a 90-minute highest-fare transfer window and a daily cap of 450. No earlier fares exist. In this example the account service is reachable and authorized for uncovered travel.

| Local time and tap | Calculation | Account after the tap |
| --- | --- | --- |
| 08:00, C local boarding | The monthly pass covers the service. Record one ride for inspection. No paid fare or counter consumed. | 1,000 available. |
| 16:00, C distance entry | Outside the monthly product. Maximum 600 before concession. Reserve 300. | 700 available, 300 held. Open journey. |
| 16:35, C distance exit | Destination fare 500 before concession. Capture 250, release 50. | 750 available, zero held. Day paid 250. |
| 17:00, E flat boarding | Eligible fare 300 after concession, within the transfer window. Pay 300 − 250 = 50. | 700 available. Day paid 300. |
| 20:00, C flat boarding | Eligible 250. Remaining cap 450 − 300 = 150. Pay 150. | 550 available. Day paid 450. |

If the exit is missing at the contractual deadline, the example tariff prices 300 provisionally. The 17:00 transfer then costs zero. A late verified exit creates a 50 credit on C and a 50 charge on E under the applicable correction policy. The final account remains 550 while operator attribution changes. Apply the correction atomically at the ledger or book the net and its linked clearing split. A disputed adjustment or expired collection authority goes to operator review. Do not initiate a new linked-card charge by replaying a validator journal.

#### Missing and conflicting taps

```mermaid
stateDiagram-v2
    [*] --> Open: distance entry
    [*] --> Completed: flat boarding
    [*] --> Unmatched: exit arrives first
    Unmatched --> Completed: matching entry recovered
    Unmatched --> Review: missing entry or uncertain order
    Open --> Completed: matched exit
    Open --> Provisional: maximum duration reached
    Provisional --> Adjusted: verified late exit
    Provisional --> Review: contested or ambiguous
    Completed --> Adjusted: late transfer or cap correction
    Completed --> Cleared: settlement accepted
    Adjusted --> Cleared: linked entries posted
    Cleared --> Adjusted: approved later correction
```

Order same-reader events by sequence, card mutations by authenticated counter and other taps by observed time **with uncertainty**. Missing sequences delay dependent finality. A tap-out may arrive first. Persist it without manufacturing an entry. At the coordinated writer prevent two open distance journeys in the same tariff-defined scope. Isolated devices can record multiple unpriced taps. Reconcile conflicts as exceptions without creating a second charge by assumption. A second entry inside a duplicate window with an identical business operation returns the existing result. A different entry while one is open must obey the missing-tap rule or route to staff. Never pair another rider's exit or silently overwrite the first trip. With ambiguous clock intervals or impossible geography, suspend automatic punitive charges and retain evidence for review.

A rider denied collection after accepted travel owes only what the approved terms establish. Mark the account receivable and deny or limit future trips under the operator's published policy. Notify the rider privately, offer staffed review and a separately authorized way to pay, and distribute a new signed list when resolved. Missing coverage or an invalid ticket at exit cannot override local emergency egress. An offline validator reports the original acceptance even after a later account refusal.

### Repository integration and authority

Both `06cb6d6fc1` and fetched main `0cea716cf5` support boarding-pass presentation and ordinary online actions. Paths beginning `scan/` refer to `src/worker/modules/scan/`.

- `src/passkit/schema/constants.ts:TRANSIT_TYPES` and `validate-fields.ts:validateStyleDict` constrain the Wallet boarding-pass style. `scan/card-pass-view.ts:passViewJson` copies the visible transit type. These fields describe the displayed pass. They convey no fare authorization.
- Reuse `scan/act-check-in.ts:commitCheckIn` with `act-check-in-statements.ts:addCheckInStatements` for simple shuttle admission. Main extracts `act-check-in-grant.ts:openCheckInGrant` from the grant path in `act-check-in-success.ts`. Reuse `scan/effects-value.ts:valueEffect`, `act-value.ts:commitValue` and `src/worker/modules/passes/publish.ts:publishPass` for an online, nonmonetary ride counter when that is the sole writer. Do not also post a travel-account debit for that ride.
- `src/shared/scan-offline.ts`, `scan/offline-policy.ts:offlineVerdict`, `src/web/scan/machine/reduce-read.ts` and `scan/batch.ts:syncBatch` retain their restricted list and sealed-code behavior. Raw tags stop at `TAG_OFFLINE`. Keep validator transactions on the protected [offline journal](#20-offline-authority-and-reconciliation).

**Proposed.** Add `src/shared/contracts/transit.ts` with strict Zod contracts and mount `src/worker/modules/transit/routes.ts` through `src/worker/app-routes-tenant.ts`. Use `service.ts` for authority and idempotency, `tariff.ts` for release validation, `journeys.ts` for matching, `pricing.ts` for deterministic calculations and `clearing.ts` for linked settlement instructions. Keep SQL in `repo-{taps,journeys,fares}.ts`. Register `jobs.ts` through `src/worker/jobs/{types,registry,cron}.ts` for bundle publication, missing sequence recovery, deadline closure, repricing, deny events and clearing reconciliation.

API paths below are relative to `/api/v1/transit/networks/{id}`. Use the [shared transaction envelope](#34-api-bridge-and-event-contracts). On a federation, the clearing authority owns one tenant and mode for this network. Its signed operator registry binds each external operator to permitted readers, routes, evidence and settlement recipients. Verify imported assertions in that scope. An operator never queries another tenant's pass or wallet directly.

| Operation | Required principal | Contract |
| --- | --- | --- |
| `POST /fare-versions` | Fare administrator and independent release approver with step-up | Stage immutable tariff, effective window and tested digest. Publish a signed future version after approval. Track validator acknowledgments. Stop affected service on expiry. |
| `GET /bundle` | Enrolled terminal for its shift, operator and route | Return authenticated clock data, policy, fare versions, signed deltas and expiry. Require full refresh on a sequence gap. |
| `POST /taps` | Enrolled terminal signing the bounded batch under its device key and delegated generation | Verify current or historically valid delegated authority. Acknowledge durable per-tap status and highest contiguous sequence with missing ranges. A receipt for ingestion confers no settlement. |
| `POST /inspections` | Inspection role, named service and shift, live scoped proof | Return only coverage, validity, receipt reference and reason for review. Record inspection separately. No boarding side effect. |
| `GET /reports` | Operator session or scoped `transit:read` reporting key | Aggregated data for the named operator. No raw journey export or authority to accept travel, debit an account or publish a tariff. |

Display journey and adjustment receipts to the authenticated rider. Give dispute staff restricted, audited access to the relevant trip. Separate detailed travel history from financial records. Expire or unlink location facts when the approved appeal and investigation windows permit. Keep only required accounting references and totals. Avoid stops, media identifiers and concession categories in general analytics.

#### Proposed records

Use [database conventions](#33-records-constraints-and-transaction-boundaries). Each table has `id TEXT PRIMARY KEY` (UUIDv7), `org_id TEXT NOT NULL REFERENCES orgs(id)`, `mode TEXT NOT NULL CHECK (mode IN ('test','live'))` and unique `(org_id,mode,id)`. All FK, unique and index lists below implicitly begin with `(org_id,mode)`. Each child also has `network_id` FK to `transit_networks` and a unique `(network_id,id)`. References between network children always include `network_id`. Add each target composite unique index first. Times use integer milliseconds and half-open intervals. Versions, generations and sequence numbers are positive. Fields are required unless marked optional.

| Table | Core fields | Constraints and indexes |
| --- | --- | --- |
| `transit_networks` | `network_ref`, `authority_generation`, `currency`, `time_zone`, `service_day_start_minute`, `state`, `agreement_digest` | Unique `(network_ref)`. Minutes 0–1439. State draft, operating, suspended or closed. Preserve the signed commercial terms for each effective generation. |
| `transit_fare_versions` | `version`, `valid_from`, `valid_until`, `release_state`, `bundle_ref`, `digest`, `operator_registry_digest` | Unique `(network_id,version)`. Index `(network_id,release_state,valid_from)`. Serialize publication against network generation. Reject overlapping active rules for one scope and time. Preserve old signed inputs. |
| `transit_media` | One of `binding_id` FK `credential_bindings` or `partner_alias_digest`, `travel_ref_digest`, `generation`, `fare_group_ref`, `state`, `valid_from`, `valid_until`, optional `wallet_ref` | Exclusive-or check. Unique `(network_id,travel_ref_digest,generation)`. Separate partial active unique indexes on each non-null binding or partner alias in the network. Index `(network_id,fare_group_ref,state)`. Wallet references resolve through the authorized ledger service. Store no PAN or global UID. |
| `transit_taps` | `media_id` FK, `transaction_id` FK `credential_transactions`, `reader_id` FK `credential_readers`, `reader_generation`, `seq`, `tariff_id` FK, `operation`, `operator_ref`, `stop_ref`, optional `line_ref` and `run_ref`, `observed_at`, `uncertainty_ms`, `received_at`, `payload_digest`, `disposition` | Immutable. Operation board, enter, exit or inspect. Nonnegative uncertainty. Unique `(transaction_id)` and `(reader_id,reader_generation,seq)`, with one terminal sequence across assignments. Unique `(network_id,media_id,id)`. Index `(network_id,media_id,observed_at)`. Unresolved media failures stay in restricted audit. |
| `transit_journeys` | `media_id` FK, `journey_scope`, optional `entry_tap_id` and `exit_tap_id` FKs, `tariff_id` FK, `service_day`, `fare_group_ref`, `state`, `revision` | At least one tap. Both tap FKs include `media_id`. Unique assigned entry and exit separately. Enforce operation role. One open journey per `(network_id,media_id,journey_scope)` by partial unique index. Index `(network_id,fare_group_ref,service_day)`. Update only against expected revision. |
| `transit_fare_events` | `journey_id` FK, `revision`, `ordinal`, `operator_ref`, `kind`, `amount_minor`, `currency`, `period_ref`, optional `original_event_id` FK and `posting_ref` | Immutable. Unique `(network_id,journey_id,revision,ordinal)`. Nonnegative integer amount and network currency. Kind identifies reserve, release, charge, subsidy, operator share, reversal or write-off. Corrections link the prior effect. Index `(network_id,operator_ref,period_ref)` and original event. |

Authenticate and persist the tap with its transaction before advancing a watermark. Replayed sequences require an identical digest. Quarantine conflicts. Under one writer for the fare group, read all affected periods, serialize against the same revision set, then commit the journey revision, fare events and posting outbox together. Protect against a concurrent **new** journey by requiring the same writer for all media in the group. Ledger commands use immutable event references. Retry a lost response against the same reference and require balanced acknowledgment before clearing. The network DB, the financial ledger and an operator's settlement service have separate commits. Compare signed statements to posted shares and hold exceptions for reconciliation.

#### Qualification

Preserve `src/passkit/schema/rules-package.test.ts`, `src/passkit/template/blueprints-first-set.test.ts` and `scan/{act-value,act-value-race,act-value-counters,act-tap-out-guard}.test.ts`. Add proposed `transit/{pricing,journeys,clearing}.test.ts` fixtures for the arithmetic above, tariff change after entry, a repeated local hour, expired concession, missing sequences, conflicting digest, duplicate boarding, a late exit after clearing, two devices at the cap, partial settlement, refund after replacement and an inspection with no reachable boarding feed. Reprocessing the same evidence must preserve total paid, cap usage and each operator's share.

Before commercial acceptance, require operator-signed product and media specifications, licensing and key rights, approved SAM and validator combinations, inspection and loss procedures, fare fixtures, clearing reconciliation, accessibility approval and written allocation of declines and disputed charges. On the [physical validator](#18-dedicated-readers-and-controllers) measure loaded throughput, contactless interoperability, field loss after each card write, crash recovery, clock and location loss, storage exhaustion and prolonged vehicle disconnection. Suspend the affected profile on an unexplained debit, cross-operator disclosure or unrecoverable committed transaction.

---

## 24. Stored value, allocations and settlement

**Decision.** Use an account-based double-entry ledger for the program's liability. Offer disconnected spending through a fully reserved venue allocation or a separate, assessed Java Card purse. Let several devices use the online account. Give each offline writer an explicitly disjoint slice. Native DESFire can carry service units or an independently approved partner purse. The baseline PassBook money program has no DESFire debit authority.

### Reuse boundary and alternatives

| Mechanism | Suitable role | Constraint |
| ---|---|---|
| `src/worker/modules/scan/effects-value.ts:valueEffect` and `act-value.ts:commitValue` | Stamps, rentals, rides without cash value, punch cards and template counters | Even a currency-shaped personalization value lacks balanced entries, holds, asset backing, settlement and dispute history. Disable legacy value mutations for any projection of a financial account. |
| `modules/billing/repo-credit-ledger.ts:reserveCredits` and `repo-credits.ts:insertCredit` | Understand idempotent credit applications and outbox patterns | `0467_billing_provider.sql` and `0529_billing_collection.sql` concern organization bills. No customer balance there. AI credits also have no consumer funding role. |
| Single central ledger | Default for multi-device use, loss, refunds, shared programs and reporting | Unavailable offline without prior delegation |
| Venue allocation | Preferred for a connected venue without Internet | Requires exclusive local authority, durable storage and unused funds stranded until close |
| Signed allowance copied to readers | Proof of a limit | Copies do not count down together. Only use with one exclusive writer or disjoint per-reader limits. |
| Java Card purse | Bounded isolated spend with hard balance and recoverable receipts | Separate package, keys, financial approval and testing. Finite recovery log and uncertain residual on loss. |
| DESFire Value with transaction MAC | Established operator products with secured terminals, or nonfinancial service counters | Fixed file semantics, symmetric trust and receipt history limits. [The proposed DESFire application](#12-standalone-mifare-desfire) is insufficient for a general merchant purse. |

Keep regulated currency programs disabled until the [responsible operator and terms](#26-regulatory-and-acceptance-decisions) are approved. The design assumes an approved program operator, custodian and settlement bank. PassBook can integrate an operator's existing ledger through the same port if it provides the required invariants. Never keep a second editable copy.

### Books and account rules

One book covers one legal entity, program, mode and currency. Each wallet links one or more scoped subjects to authorized fund classes. Restrict a shared program to contracted members, record the beneficial owner and acceptance merchants, and settle through the named operator. Cross-organization acceptance is a contractual relationship, never a query by global user ID.

| Normal balance | Example accounts | Changes |
| --- | --- | --- |
| Debit asset | Custody cash, processor clearing, merchant recovery receivable | Funding settlement, payout, processor reversal and chargeback recovery |
| Credit liability | Available holder funds, held funds, delegated reserve per allocation, merchant payable, refund payable | Loads, spend, release, settlement and restitution |
| Debit expense | Approved promotion or program loss, processor costs | Explicit externally funded benefit, fee or unrecoverable loss |
| Credit income or equity | Recognized fees, sponsor contribution, capital reserve | Contractual fee or funding source. No automatic breakage on card expiry. |
| Memorandum, separate units | Nonconvertible loyalty points, meal counts, equipment units | Use pass actions where sufficient. If conservation is required keep a separate unit ledger with no implicit FX. |

- Store positive integer minor units per line and a debit/credit side. Use signed 64-bit range with checked addition, a stricter business maximum and exact decimal-string transport for totals beyond JavaScript's safe integer range. Never round through a binary float. Use [ISO 4217](https://www.iso.org/iso-4217-currency-codes.html) exponent and versioned [provider exceptions](https://docs.stripe.com/currencies). USD 12.50 is 1250. JPY 500 is 500. No currency conversion on the card.
- Require balanced debits and credits **in each book**. No monetary journal can net USD against another currency, merchant, legal entity or test account. A permitted FX service posts two linked fully balanced journals through explicit clearing accounts with rate, fee, rounding and quote expiry. Default disabled.
- Prefer one wallet per owner and program, accounts per currency, purpose and fund class, and lots per source and restrictions. Keep paid gift principal separate from promotional value. Spend only eligible lots in published order, preserving the consumed lot breakdown for refunds. State eligible merchants, remaining use, transfer and expiry terms before consent.
- The usable online amount is the posted credit balance of the available liability. Held and delegated amounts moved to other accounts have **already** been deducted. A card's remaining amount is a sub-balance within the delegated reserve. Never add both to the total. Display stale reserve as “awaiting sync”, with a timestamp. Never call it currently spendable online.
- The posting service enforces account ownership, currency, status, balance floor, spend velocity, active reservation, original sale, applicable refund ceiling, merchant limits and unique business reference in one serializable transaction. Lock accounts in deterministic order. Add immutable lines, update projections and the outbox together. Retry a serialization failure with the original reference. Recompute and compare projections continuously. [Immutable transfers](https://docs.tigerbeetle.com/reference/transfer/) and [two-phase reservations](https://docs.tigerbeetle.com/coding/two-phase-transfers/) are useful design precedents. The proposed [database](#33-records-constraints-and-transaction-boundaries) uses dedicated transactional storage for the financial owner.

### Posting instructions

Each row describes an atomic set of lines. Amounts are positive. References point to the original journal, authorization and actor. Neither refund nor reversal edits a prior line.

| Operation | Debit | Credit | Release condition |
| --- | --- | --- | --- |
| Cleared load | Cash or confirmed processor receivable | Available holder liability | Verified funded load. A pending method setup, authorization or soft promise cannot create offline value. |
| Provider settlement | Cash and separately booked fees | Processor clearing at gross | Match provider balance transaction and payout. Avoid deducting a fee twice. |
| Reserve an online purchase | Available | Held | Exact authorized amount, deadline and merchant |
| Capture a hold | Held | Merchant payable, plus any signed fee split | Unique sale. Return unused hold to available. Resolve ambiguous captures before expiring anything. |
| Cancel confirmed unused hold | Held | Available | Single release linked to the reservation |
| Delegate offline | Available | Dedicated delegated reserve | Exclusively assigned carrier or venue generation, pending activation included |
| Import valid offline spend | Delegated reserve | Merchant payable | Matched unique receipt and complete predecessor sequence |
| Close allocation | Delegated reserve | Available | Frozen final balance verified against all posted effects |
| Purchase without hold | Available | Merchant payable | Online writer has sufficient funds and no disallowed lot |
| Payout | Merchant payable | Cash | Verified payee, cutoff, settlement batch, bank acknowledgment |
| Cancel unfulfilled sale before payout | Merchant payable | Available | Verified original and reason. No new card load. |
| Refund after payout | Merchant receivable or funded merchant reserve liability | Available | Refund approval, original funding terms and merchant recovery right. Collect against the receivable separately. |
| Permitted transfer | Sender available | Recipient available | Same book, permitted funds and verified parties. No transfer of outstanding allocations. |
| Disputed incoming funds removed | Dispute receivable where recoverable, otherwise funded loss | Processor clearing or cash | Freeze recoverable amounts under policy, preserve old receipts. Resolve by settlement, authorized offset or loss. |
| Exceptional adjustment | Approved expense, payable or available | Named compensating account | Dual control, evidence and reason code. Never a direct balance edit. |

A balanced book alone is insufficient. Treasury must verify liquid eligible backing for every spendable liability. Prefund a reserve or restrict the new credit until the operator can lawfully count the receivable and provide liquidity. For covered Washington money transmitters review [RCW 19.230.200](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.200) and [19.230.210](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.210).

A prepaid refund normally restores the funded liability to the same program and fund class. A legally required cash redemption debits the available liability and credits cash, or first credits a separate cash-out payable. A linked-card refund uses the original processor charge. Never do both. A provider-funded load that is later disputed does not erase merchant sales. Assign chargeback exposure before allowing early availability. Reconcile by currency and lot each day against bank cash, processor clearing, merchant statements and outstanding allocations. Track pending authorizations, reserves, reversals, disputed items, aging and payout shortfalls separately.

### Offline purse protocol

Use the [separate purse](#09-java-card-packages-and-ownership) with its own terminal trust root. For the baseline program allow one current allocation per instance. Example starting limits are USD 30 per purse, USD 15 per sale, 16 unacknowledged receipts and a four-hour verifier window. Actual limits also include agreement, operator, funds, currency, device and legal rules. A passive card can enforce a numerical cap, counter, role and program. Its reader must enforce time and customer interaction. Disable a program that needs card-side time enforcement without reliable hardware.

1. Online, verify control of the wallet, merchant program and target purse key. Request 3,000 from a cleared 5,000 available. The ledger reserves first. An HSM authorizes a unique, expiring installation bound to the target credential, allocation, generation, amount, currency and terminal policy. Release an unactivated reservation only with proof that no deliverable authorization was released or that a protected cancellation durably advanced the target’s minimum accepted generation and closed all in-flight sessions. An empty slot read alone is insufficient.
2. A qualified station sends the signed ALLOCATE in a protected management session. The applet enforces increasing generations and an empty, settled slot. It commits the state and proves the result. A lost response triggers status and read-back. Never automatically issue a second load. When the reserve is active the cloud, phone and any DESFire application can spend none of those 3,000 units.
3. Show the amount, merchant, units and offline effect on a trusted display. Require affirmative confirmation or an active, specifically capped express policy. Record the approval and bind the effect to the original terminal instruction. Use a terminal with independent display and input guarantees or a separately authenticated user client for higher-risk amounts. No approval by the staff web page alone.
4. Read authenticated current purse state. Compare expected allocation, merchant authorization, generation, counter, positive amount, currency, ceiling and cap. Persist intent then debit once, producing a recoverable [receipt](#11-card-data-formats-and-interoperability-vectors). Require proof of success before delivering the purchase. Only a correct status read can disambiguate a lost reply. No attempt at a second source.
5. Reader and card retain evidence until contiguous acknowledged import. A card can be carried to an authorized recovery terminal. A proof of debit without purchase or delivery evidence freezes the merchant payout for review. A debit without delivered goods is reversed through a compensating journal when confirmed. The purse never accepts an ordinary refund command.

### Worked USD example

Amounts below are cents. The new allocation starts at counter 0. The encoding fixture uses a separate continuing stream. The example starts after a verified cash load. The USD 50 is an ordinary prepaid account in a program approved for this use. It is not a claim about a particular state's gift card exemption.

| Step | New entry, debit → credit | Cash | Available online | Delegated book reserve | Actual purse | Merchant payable |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1. Fund | 5000 cash → available | 5000 | 5000 | 0 | 0 | 0 |
| 2. Reserve | 3000 available → delegated | 5000 | 2000 | 3000 | Not loaded | 0 |
| 3. Activate | No new entry, proof of 3000 acknowledged | 5000 | 2000 | 3000 | 3000 | 0 |
| 4. Till A offline sale, response lost | Card commits 1250 at counter 1. No cloud entry. | 5000 | 2000 | 3000 | 1750 | 0 |
| 5. Till A recovery | Same transaction, authenticated status and proof. Deliver once. | 5000 | 2000 | 3000 | 1750 | 0 |
| 6. Till B, also disconnected | Reads 1750. A 2000 request exceeds funds and sale cap. Refuse. | 5000 | 2000 | 3000 | 1750 | 0 |
| 7. Till A upload | 1250 delegated → merchant payable | 5000 | 2000 | 1750 | 1750 | 1250 |
| 8. Replay after lost upload ACK | Same receipt, no entry | 5000 | 2000 | 1750 | 1750 | 1250 |
| 9. Full refund before payout | 1250 merchant payable → available | 5000 | 3250 | 1750 | 1750 | 0 |
| 10. Old card lost | Suspend, block collection of new grants and alert readers. No entry. | 5000 | 3250 | 1750 | Unknown | 0 |
| 11. Issue replacement | New key and empty purse. Access only 3250 available online. | 5000 | 3250 | 1750 | New 0 | 0 |
| 12. Old card recovered and frozen, no other spends | 1750 delegated → available after complete import | 5000 | 5000 | 0 | Both disabled or 0 | 0 |

At step 4 the holder has 3,750 economically unspent. The ledger still shows 5,000 of total liabilities because the 1,250 merchant claim remains inside the reserve until import. At step 7 the operator owes 3,750 to the holder and 1,250 to the merchant. At step 9 the holder again has 5,000, of which only 3,250 is online. The refund does not credit the card. A second reader presented with a legitimate smaller sale, for example 1,000, would require a new confirmation, observe counter 1, advance to 2 and leave 750. If receipt 2 uploads first, hold it for 1. This branch is excluded from the table.

**Loss branch.** If the old card never returns, stop after step 11. Keep the unproved 1,750 restricted. For an immediate contractual replacement guarantee, fund 1,750 extra cash from a sponsor against program capital, then debit loss expense and credit available by 1,750. Cash is now 6,750, online available 5,000, old exposure 1,750. A late valid old-card receipt for 500 debits delegated and credits merchant payable, leaving delegated 1,250 and payable 500. On established finality release an insured residual against the program's approved recovery account under its contractual and accounting rules, never a second customer refund.

**Settlement branch.** If the original sale settles before step 9, debit payable and credit cash 1,250. Cash 3,750 backs available 2,000 and delegated 1,750. A later full refund debits a collectible merchant receivable and credits available 1,250. While cash is 3,750 and the receivable is 1,250, immediate availability assumes treasury-approved backing and liquidity. Otherwise credit a restricted refund payable until funding clears. Collecting from the merchant debits cash and credits the receivable 1,250. Cash returns to 5,000. If collection fails, use the funded loss policy. A second refund under another key must still fail the original sale's cumulative refund check.

### Product safeguards

Engage a regulated partner before opening acceptance across unrelated organizations, cash-out, P2P transfers or reload from credit. Preserve source restrictions across replacement. A promo expiry must not take paid principal with it. Apply unclaimed-property review before breakage and keep available balances accessible when a card expires. Where a statutory small-balance cash redemption cannot be honored with outstanding disconnected allocations, keep that gift program online or at a single capable venue. See [compliance](#26-regulatory-and-acceptance-decisions).

Merchant settlement closes by book, merchant, cutoff and sequence range. Atomically claim each newly payable journal component once across all cutoff dates with its unique payout instruction, produce a gross/refund/fee/net statement, authorize payee changes separately and use an idempotent payout instruction. Pending bank responses freeze that instruction. Return, failure and dispute are new status events and compensating postings. Missing statements, nonzero trial balance, reserve shortfall or a forked receipt sequence stop affected settlement and raise an incident.

---

## 25. Paying a participating merchant by reference

**Decision.** The physical credential represents an audience-specific relationship. The named seller charges a saved provider method under a separate agreement. Start with Stripe-hosted setup and Connect direct charges where approved. Use the seller as merchant of record, with its own customer and method references. For a new in-person-triggered stored-credential channel require written processor and acquirer classification before launch. Do not submit a PassBook tap as an EMV card-present transaction.

### Current integration and the new boundary

`src/worker/connectors/stripe/index.ts` registers webhook recipes. `stripe-payments.ts:stripePayments.adapt` maps a paid payment-mode `checkout.session.completed` by PaymentIntent, and a fully refunded `charge.refunded` can void the associated pass. A partial refund does not. `stripe-subscriptions.ts` serves a different recipe. `connectors/lib/hmac.ts` has the Stripe header-window verifier. None of these initiates a charge.

**Fence the existing recipe.** It accepts paid Checkout events without a new merchandise-purpose discriminator. A second webhook URL alone is insufficient. Use a separate processor account for the new flow or require verified registration of each ticket and merchandise Session and PaymentIntent by account, mode and exclusive purpose before permitting a shared account. Hold unclassified events on mixed accounts. Filter both initial issuance and refund processing in the trusted connector dispatch before the recipe can mutate a ticket. Preserve existing ticket-only accounts. Apply the same delegated-right fence to any refund-triggered void. A refund can complete financially while a local admission decision awaits reconciliation.

`src/worker/modules/billing/inbound.ts:receiveBillingWebhook` verifies, normalizes and persists organization billing events. `src/worker/billing/providers/manual/index.ts` is the current billing provider. Reuse the verified-input, durable inbox, outbox, generated registry and service-context conventions. Keep payment collection, provider secrets, consent, disputes, accounts, scopes, endpoint destinations and retention independently owned in `modules/payments/`. No consumer agreement follows from a scanner PIN, kiosk waiver or invoice credit.

### Onboard and save

1. Contract with the seller. Validate legal entity, country, business and merchant categories, approved items, beneficial owners, tax, customer support, refund terms, liability, settlement route and accurate statement descriptor. Use [Connect hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding), verify account capabilities, charges, payouts and current requirements after return and on account events. Pause affected operations on restriction or deauthorization. Never collect onboarding documents in the scanner.
2. Bind one tenant and mode to an authorized processor account using a verified relationship. Stripe's [merchant-of-record guidance](https://docs.stripe.com/connect/merchant-of-record) assigns direct charges to the connected account. The transaction objects live [on that account](https://docs.stripe.com/connect/direct-charges?platform=web&ui=stripe-hosted). Scope every read, refund, replay, customer and webhook to provider, mode and account. Do not introduce destination charges, pooled funds or split transfers without redesigning liability, onboarding and reconciliation.
3. The signed-in customer chooses “Save a card for Ice Rink A”. Show the merchant, purpose, optional future reuse, prompt or express behavior, item classes, max purchase, frequency, cumulative limit, expiration, cancellation and any delayed collection terms. Require separate affirmative approvals for later merchant-initiated charges and marketing. Save the exact terms version, locale, agreement time, actor, merchant, use and evidence. Provide a copy and accessible cancellation.
4. Create a merchant-scoped Customer and [hosted Checkout Session in setup mode](https://docs.stripe.com/payments/checkout/save-and-reuse?payment-ui=stripe-hosted). Send a short-lived handoff to the authenticated holder. The return page never proves success. Verify the event and fetch the SetupIntent, checking status, account, customer, mode, expected ID and permitted method type. [SetupIntent](https://docs.stripe.com/payments/setup-intents) may require authentication. The PSP stores the account details. Keep only protected provider IDs and necessary display metadata, such as brand and last four. No PAN, CVC, track, PIN or authentication secret in a PassBook record, receipt, NDEF, QR or log.
5. Activate versioned `payment_agreements` against internal `payment_methods`. The credential identifies an eligible relationship. Processor references remain in the payment service. Default one method per merchant, purpose and currency preference within a customer account. Allow several independent agreements. Show the chosen method on the customer surface. A change invalidates outstanding unconfirmed selections. Loss suspends express use tied to that credential without erasing the underlying method.
6. For a customer who wants the same funding source at the gym, collect a new merchant-specific agreement. Prefer a separate setup. Stripe's [approved sharing flow](https://docs.stripe.com/connect/direct-charges-multiple-accounts) can clone eligible platform methods for direct charges. Clones are independent objects, have separate lifecycles and require the supported customer attachment or one-use workflow. Evaluate geography and SCA first. No cross-account use of a raw `pm_…` and no promise of universal “save once”. Evaluate [Terminal method collection](https://docs.stripe.com/terminal/features/saving-payment-details/overview) only on supported payment hardware.

A restricted internal reference can still authorize financial activity. Protect it with scoped credentials, encryption, limited decryption services and provider-specific ACLs. Assess [PCI DSS](https://www.pcisecuritystandards.org/standards/pci-dss/) with the acquirer or QSA, including the website, service provider role and ability to affect checkout. A hosted form and a token do not decide PCI scope. Review [Stripe's restricted businesses](https://stripe.com/legal/restricted-businesses) before any stored-value loads, gift cards, payment facilitation, financial service or debt program. Permission for ordinary merchandise does not cover these additional uses.

### Purchase protocol

```mermaid
sequenceDiagram
  participant M as Rink POS
  participant P as PassBook
  participant H as Holder
  participant S as Merchant processor
  M->>P: Open purchase USD 12.50, order and till
  P-->>M: Signed purchase intent
  M->>P: Scoped tap evidence for this intent
  P->>H: Show merchant, items, total and saved method
  H->>P: Approve exact purchase
  P->>P: Recheck consent, method, limits and order
  P->>S: Create or confirm under merchant account
  opt Authentication required
    S-->>H: Processor challenge
    H->>S: Complete authenticated flow
  end
  S-->>P: Verified outcome, asynchronous events
  P-->>M: Fulfill once or hold
  P-->>H: Customer receipt
  S-->>P: Payout and dispute records later
```

- The POS authenticates as an approved merchant installation. Bind order lines, taxes, gratuity, merchant, terminal, currency, amount, nonce, expiry and allowed funding choices before the purchase tap. Any change requires a fresh decision. Never charge under a generic identity or membership purpose. A Basic or SUN reference can locate a relationship only with independent authenticated customer confirmation. Never display a linked method to staff from a UID alone.
- Use a trusted holder app or provider checkout by default. Show “Ice Rink A · USD 12.50 · Visa ••42” and confirm. If a QR handoff is needed, the receiving account must authenticate and prove it owns the selected agreement. For an approved express program require a qualifying challenge credential, a dedicated customer-facing amount display, restricted product and terminal, explicit opt-in and feedback, current online agreement, sufficient per-sale and cumulative limits and an available step-up path. Example maximum USD 10 per order and USD 25 per rolling day. The example USD 12.50 requires confirmation. A silent tap at an ordinary gate cannot qualify.
- Record a transaction-bound approval by the customer or the permitted express policy decision. Acquire a unique order attempt and reserve cumulative limits atomically before provider submission. The merchant, amount, authorization kind, policy version and method are immutable within that attempt. Prevent concurrent terminal requests against the same order even with different idempotency keys.
- Prefer hosted Checkout for an interactive payment. For an approved explicit saved-method flow use one merchant-scoped PaymentIntent per intended order attempt, bound to the approved customer and method. A new attempt on another method requires the previous attempt to be conclusively unsuccessful or cancelled and fresh approval. Never race a pending intent with Checkout. Before replacement confirm a hosted [Session has expired](https://docs.stripe.com/api/checkout/sessions/expire) or reconcile both the completed session and its asynchronous payment result. Changing the chosen method at hosted checkout requires explicit confirmation of that method and updated recorded authorization. Respect provider amount and currency limits.
- Determine transaction indicators with the processor. [Stripe's CIT/MIT distinction](https://docs.stripe.com/payments/cits-and-mits) makes active buyer participation material. An intentional purchase remains customer-initiated even if the buyer previously saved the method. A confirmed express purchase is not automatically an MIT. Unattended scheduled or variable collection requires an applicable prior mandate, original transaction linkage, approved reason and off-session setup. Later transmission after an outage does not change classification by itself.
- If the [PaymentIntent](https://docs.stripe.com/payments/paymentintents/lifecycle) requires action, hand control to the customer for [3-D Secure](https://docs.stripe.com/payments/3d-secure/authentication-flow) or another provider step. Honor SCA and applicable mandates. No PIN from an unrelated scanner can replace them. On abandonment, denial or expiration cancel or reconcile before retry. Do not keep the card in the RF field. Show “Confirm on your phone”, “Payment pending” or “Declined, choose another method” only as warranted.

| Recorded fact | What the merchant can conclude |
| --- | --- |
| Valid PassBook presentation | The expected relationship was presented at the specified assurance |
| Approved order | The customer or valid express policy authorized this purchase |
| Merchant accepted delayed obligation | Goods may be released at merchant risk only |
| Prepaid reservation | One defined writer has exclusive use of those funds, subject to the actual spend |
| Issuer authorization or `requires_capture` | Eligible amount is authorized subject to capture rules and deadline |
| Verified successful capture | Fulfill the order once under the merchant policy. Refund or dispute remains possible. |
| Matched settlement and bank payout | Corresponding cash movement reconciled, subject to later returns or disputes |

#### Durable provider workflow

Commit a local operation and outbox before contacting the provider. Record parameters, account, API version, deterministic operation key, provider ID when known, cumulative amount, deadlines and latest authoritative status. The submitter claims the operation under an active merchant grant. Never hold a database transaction across the PSP call. [Stripe API v1 idempotency](https://docs.stripe.com/api/idempotent_requests) has finite retention, with pruning possible after 24 hours. On transport or 5xx ambiguity query the original object and account, inspect correlated events, retry only the same request inside a valid idempotency window, and reconcile unresolved orphan creates before any new attempt. Preserve PassBook's operation identity longer than the provider key.

Verify the raw-body signature and signed timestamp before trusting fields. Separate test and live records after verifying signed `livemode`, since production Connect endpoints can receive both. Separate platform and [connected-account destinations](https://docs.stripe.com/connect/webhooks?accounts-namespace=v1). Check the expected account and object ownership against the local order. Persist event ID, account, mode and evidence digest before acknowledging. [Webhook handling](https://docs.stripe.com/webhooks) must tolerate retries, duplicates and reordering. Fetch authoritative state for conflicts, index each effect by the underlying charge, refund, dispute or balance transaction, and use an outbox replay for missing events. Never mark paid from a redirect. A different event ID can describe the same effect.

Partial and full [refunds](https://docs.stripe.com/refunds) name the original provider charge, payee and merchant. Enforce combined pending and successful refund amounts against captured proceeds. Track failure and return before offering a replacement. A dispute holds overlapping refunds for review. Retain approval, delivery, terms and communication evidence within policy. Respond before provider deadlines. [Direct-charge dispute responsibility](https://docs.stripe.com/connect/disputes) depends on account and negative-balance configuration. Contract the final loss owner. Match gross sales, tax, provider fees, application fees, refunds, chargebacks and reserves to [balance transactions and payouts](https://docs.stripe.com/reports/payout-reconciliation). A direct merchant sale is not a liability in the PassBook prepaid wallet.

### Offline linked purchases

**Default.** Offer the customer a separately funded prepaid allowance before the outage. Otherwise decline the saved-method purchase or let the customer choose an approved alternate payment. Enable credit only for a merchant that explicitly accepts losses and has a compliant collection channel.

| Option | When it works | What it cannot promise |
| --- | --- | --- |
| Pre-funded venue reserve | Local POS devices can reach their assigned site writer | Other disconnected devices cannot share this pool |
| Pre-funded Java purse | A qualified terminal can debit the one assigned secure card | Other devices see only their own remaining online funds. Balance recovery can require final receipts. |
| Online preauthorization before the outage | One specifically authorized order, approved category and maximum with a single local fulfillment budget | No general reusable credit line. Observe [actual capture expiry](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) and permitted capture count, partial release and amount changes. An expired or ambiguous hold cannot be assumed valid. |
| Signed card or venue credit allowance | Only after underwriting. Each allowance has one writer or disjoint sublimits and an explicit merchant guarantee. | Controls exposure, supplies no cash and cannot bind the bank |
| Deferred collection | Previously agreed merchant credit, signed order and sale evidence, valid regulated terms | Collection can fail. A stale mandate, changed account or SCA can require a new customer action. |
| Processor store-and-forward | Separate supported payment transaction with actual payment credential, configured approved reader, SDK, country and payment method | [Stripe Terminal documents deferred authorization and decline risk](https://docs.stripe.com/terminal/features/operate-offline/collect-card-payments?reader-type=internet&terminal-card-present-integration=terminal&terminal-sdk-platform=ios). It does not forward an arbitrary PassBook token as a card read. |
| Network offline decision, deferred transit or aggregation | Only for an approved issuer, acquirer and scheme product, qualified acceptance device and risk settings | No such permission derives from a PassBook APDU or a Connect integration |

Example merchant-credit policy, **off by default**. USD 10 per sale, USD 20 per preallocated customer line, USD 100 per terminal, USD 500 per site, maximum 60 minutes since the last valid mandate and deny-list refresh. Issue five disjoint terminal ceilings of 100. Keep the customer ceiling at one site writer or in a separately approved enforceable allowance, or partition it before disconnection. Reserve against every applicable parent ceiling before partition. Atomically consume available limits and create the local receivable with its evidence and delivery reference. The prepaid purse has no merchant credit operation. Treat an unknown commit as used until recovery. Independent terminals with the same cached USD 20 limit cannot enforce a total of USD 20. If this cannot be proved, refuse. No first-use credit, cash equivalents, tips after confirmation or automatic rollover. A purchase of 12.50 exceeds this risk policy.

| Outcome | Customer surface | Till and books |
| --- | --- | --- |
| 12.50 from reserved purse | “USD 12.50 paid from prepaid balance · USD 17.50 remaining” | Verified local debit, receipt pending upload, no bank attempt |
| 8.00 permitted merchant credit | “USD 8.00 owed to Ice Rink A · payment will be requested later” plus terms and receipt | “Accepted at merchant risk · collection pending”. Record merchant receivable and delivery. No paid status. |
| No approved offline path | “Connect to pay or choose another method” | No sale, no hidden queued charge |
| Later decline | “USD 8.00 still due · review and pay” | Unpaid receivable, suspend further credit, follow dispute and notice policy |

At sync verify the original proof, allowance, order, mandate version and delivery. Resolve duplicates before collection. Recheck current status and applicable authority. Use only the approved delayed-presentment or collection method. If the payment was revoked, needs customer authentication, changed brand or funding method, or lacks a valid mandate for this collection, request a fresh customer-initiated payment. Never automatically try another saved method. A failed collection leaves a merchant claim subject to applicable consumer rights. Apply permitted notices, retry limits and dispute holds. Use an authorized servicing process or write off. A cancelled uncollected sale reverses the receivable. After capture use a refund against the collected charge. Do not submit prohibited debt refinancing or pass a receivable to an unapproved collector.

### US network decision and future open-loop card

Public rulebooks reviewed **26 December 2026**. Apply current regional amendments, non-public bulletins, merchant category and the sponsor agreement before production. Obtain written program approval before launch.

| Model | Evidence and decision |
| --- | --- |
| Participating merchant charges its own stored method | [Visa Core Rules, 24 October 2026, Table 5-19, pp. 467–468](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=467) describes agreement and usage terms. [Mastercard Transaction Processing Rules, 9 June 2026, §§5.3–5.7](https://www.mastercard.com/content/dam/mccom/shared/business/support/rules-pdfs/transaction-processing-rules.pdf#page=204) cover consent and transaction indicators. Obtain approval for the checkout, card-on-file channel and appropriate descriptors. This is the selected one-merchant flow. |
| One Visa-fronted card automatically charging a second card for each purchase or exact remainder | [Visa §§4.1.1.6, 5.8.20.1 and glossary pp. 847–848, 851](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=490) prohibit issuer and acquirer card fronting of this kind in the US. The cited definition covers the same owner’s two accounts with at least one Visa account and the specified automatic funding or reimbursement link. The EEA/UK provisions refer to approved programs. The glossary distinguishes some fixed-amount reloads. Do not treat any exclusion as general permission. Reject US exact-match reimbursement. |
| Staged wallet paying the seller and separately charging a funding instrument | [Visa §§5.3.3 and 7.4.6.1](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=382) impose registration, merchant acceptance, geographic, processing and identifier restrictions, including a payment-facilitator contracting restriction for staged wallets. A generic Connect configuration cannot be presumed eligible. [Mastercard Rules, 1 December 2026, §7.6.7](https://www.mastercard.com/content/dam/mccom/shared/business/support/rules-pdfs/mastercard-rules.pdf#page=163) require specific acquirer obligations, CNP funding, identifiers and prohibit completing the staged payment leg with a Mastercard or Maestro branded card. Reject a self-assembled reimbursement wallet. Require written scheme determination for any separate proposal. |
| Approved pass-through network token | [EMV payment tokenisation](https://www.emvco.com/emv-technologies/payment-tokenisation/) can restrict a payment credential to an approved usage domain. [Visa §4.1.15.6](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=235) requires issuer registration to participate in Visa Token Service. A saved processor method is neither a contactless network token nor authority to personalize another issuer's card. Require issuer, token requestor, lifecycle, device and network support for this exact form factor. |
| Sponsored open-loop issuance | Consider a separately issued, funded account, with actual network application and issuer authorization. Keep it independent of the saved-method purchase. Default to separate media until coexistence, consumer disclosures, routing and scheme approval are proven. |

A branded open-loop product requires an issuer or sponsoring bank, licensed program manager as applicable, approved BIN and issuer processor, KYC/AML and sanctions controls, fraud and dispute operations, network product and artwork approvals, authorized key ceremonies, approved applet and personalization profile, issuer scripts and lifecycle management, certification of the applicable interfaces, terminal interoperability and end-to-end authorization, clearing and settlement. Validate the [EMVCo approval scope](https://www.emvco.com/wp-content/uploads/2025/10/EMVCo-Approvals_Evaluations_eBook_FINAL-TAGGED.pdf) with the scheme. An acceptance-terminal kernel approval is different from a card product approval. Require the applicable PCI [physical production](https://www.pcisecuritystandards.org/standards/card-production-and-provisioning-physical/) and [logical production](https://www.pcisecuritystandards.org/standards/card-production-and-provisioning-logical/) controls. Verify PPSE exposure and routing without exposing unrelated applications. No proprietary PassBook AID is accepted by an ordinary terminal on its own.

A separately contracted multi-seller wallet would change both commercial classification and operational risk. Approval of one direct seller flow cannot be reused for a common wallet. [Visa §5.3.3.3, p. 383](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=383) specifically addresses expansion of merchant wallets across merchant corporations and multiple spend categories, with an MCC-based definition. Require a new classification before expanding. [Compliance](#26-regulatory-and-acceptance-decisions) covers additional regional gates, including combining several instruments on the same physical card.

---

## 26. Regulatory and acceptance decisions

**Proposed launch boundary.** Enable a named program, issuer, jurisdiction, instrument, acceptance network and funding route only after review of the actual contracts, interface, artwork and funds flow. Keep cross-merchant balances, transfers, lending, deferred collection and payment credentials disabled by default. The physical format cannot decide the legal status of a product.

This is a review checklist for a US deployment with a Washington example, researched **26 December 2026 UTC**. It does not establish licensing, legal compliance or acceptance by any authority. Require current local advice, acquiring and issuing partner approval where applicable, and an owner for each ongoing obligation. Reopen the decision when merchants, marketing, limits, acceptance locations, data uses, withdrawal options or governing rules change.

### Before allowing a new instrument

| Decision owner | Evidence to retain | What blocks activation |
| --- | --- | --- |
| Issuer and counsel | Issuer, balance obligor, program manager, retailer, settlement bank, processor, custodian, merchant of record and jurisdiction by sale, holder and redemption. Identify who controls funds from load until refund or redemption. | An unidentified liability owner, unsupported state or unapproved custody arrangement |
| Payments and treasury | Signed agreements, licensing analysis, approved acceptance list, settlement and insolvency protections, reserves, dispute responsibility and reconciliation tests | Undefined shortfall, unsupported offline obligations, inability to return customer money |
| Privacy and security | Purposes, lawful basis, data classification, controller and processor responsibilities, processors and locations, key access, retention, deletion and breach obligations | Unnecessary identifiers, unbounded location collection or unexplained secondary use |
| Product and operations | Exact terms version, material disclosures, accessible alternative, recovery, fees, customer support, cancellation, disability access and refusal flow | Unavailable mandatory disclosures or a required cash, dispute or cancellation remedy that fails without connectivity |
| Relying party | Authorized issuer and credential type, proofing method, accepted transaction, liability and documented assurance | No agreement to accept PassBook evidence for that purpose |

Bind these approvals to a version in the signed reader and issuer policies. Expired approval stops **new** exposure. Preserve settlement, reporting, disputes and lawful access to existing balances. A new route requires a new decision even when it shares hardware with an approved one.

### Washington readers and identifiers

[RCW 19.300](https://app.leg.wa.gov/RCW/default.aspx?cite=19.300&full=true) matters to a card shared between organizations. Section .030 restricts commercial remote RFID reading. Examine issuer and affiliate status and the actual exceptions, including a transaction initiated by the possessor or a necessary transaction read. A generic partnership agreement or holding a card near a gate cannot authorize unrelated tracking.

- Arm one explicit purpose and display the operator, purpose and any amount before the deliberate tap. Configure gates for a bounded presentation area. Disable passive attendance tracking and automatic capture of nearby credentials. Document a basis for self-service and staff use separately.
- For incidental reads of another device, the .030(2)(i) exception addresses no disclosure, no use and no storage or prompt destruction. Discard unrelated data locally. Never send stray identifiers, failed unrelated application responses or their hashes to the server, analytics, logs or retry cache. Distinguish an unsupported card from a relevant authorized attempt with failed authentication.
- Do not scan external badges or government IDs for enrollment without authority. [RCW 9A.58](https://app.leg.wa.gov/RCW/default.aspx?cite=9A.58&full=true) separately addresses enhanced Washington licenses and identicards. Restrict proofing to authorized channels. A cardholder's permission to join the gym does not authorize importing a staff badge.

### Monetary products

#### Classify each flow separately

| Program | Question for counsel and operator | Product restriction |
| --- | --- | --- |
| Rental units, punches, meal rights, trips | Is this an entitlement to a specific service, an advance payment or a money equivalent? What happens on cancellation? | Keep units and paid currency distinct. A user-facing label cannot convert redeemable funds to points. |
| Single-issuer paid balance | Who issues and redeems it, can it be reloaded, marketed as a gift, transferred or cashed out, and where? | Restrict merchants contractually and technically. Preserve principal and source lots. |
| Gift or promotional offer | Which instrument embodies the promise and where must terms appear? Were goods, money or another consideration exchanged? | Separate purchased and award amounts through refunds, migration and expiry. |
| Transit, campus and multi-merchant value | Are operators related under **each** applicable definition? Can an issuer settle funds to unrelated merchants? | Require a program-specific regulated partner or a documented basis for each exception. A list of participating merchants alone is insufficient. |
| Saved payment reference | Does PassBook merely pass an authorized purchase to the merchant's provider, or control proceeds, split settlement or acquire merchants? | Use the [approved merchant and provider path](#25-paying-a-participating-merchant-by-reference). No synthetic prepaid load to disguise a funding transfer. |

**US federal.** [FinCEN's prepaid access guidance, questions 1–4 and 16–17](https://www.fincen.gov/resources/statutes-regulations/guidance/final-rule-definitions-and-other-regulations-relating) describes a Bank Secrecy Act prepaid-program exclusion for qualifying closed-loop access up to USD 2,000 maximum per device or vehicle in a day. Check cumulative reloads even after spending. Determine what constitutes one device or vehicle when the same card carries several applications or when one account has several carriers. Do not multiply the threshold by AID or treat the offline reservation as the entire balance.

Review the [separate seller tests in 31 CFR 1010.100(ff)(7)](https://www.ecfr.gov/current/title-31/subtitle-B/chapter-X/part-1010/subpart-A/section-1010.100), including use before required identity verification and controls to prevent more than USD 10,000 of sales of any prepaid access to one person in a day. Apply limits across selling channels before load. Refuse disconnected loads where aggregation is required. [Further FinCEN guidance](https://www.fincen.gov/resources/statutes-regulations/guidance/frequently-asked-questions-regarding-prepaid-access/) discusses defined groups of merchants and mandated small cash refunds. It grants no blanket cash withdrawal permission.

Identify provider and seller roles, registration, AML program, verification, suspicious activity reporting, record access and [sanctions responsibilities](https://ofac.treasury.gov/recent-actions/20190502_33). Do not apply all obligations equally to every agent. A [FinCEN payment processor determination](https://www.fincen.gov/resources/statutes-regulations/administrative-rulings/application-money-services-business) turns on facilitating a purchase or bill, formal agreement with the seller or creditor and qualifying clearing and settlement throughout, including disbursement. Review separately from prepaid status.

**Washington.** [RCW 19.230.010(6), (18), (20)](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.010) distinguishes closed-loop use with the issuer, affiliates or functionally related providers from open-loop use, and addresses noncash rewards. A rink, unrelated gym and transit company sharing spendable credit require a fresh analysis. The payment-facilitation provision in [.020(9)(c)](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.020) requires the specified settlement channel, written payee contract and discharge of the payer's obligation. Obtain a licensing determination under [.030](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.030) before advertising or offering regulated services. Repeat for every relevant state.

#### Gift, expiry and redemption tests

1. Apply [Regulation E §1005.20](https://www.federalreserve.gov/frrs/regulations/section-100520-requirements-for-gift-cards-and-gift-certificates.htm) to the actual instrument. Review specific exclusions for admission, appropriately marketed reloadables and qualifying awards. Where covered, distinguish card expiry from underlying funds. Check the five-year protections measured from initial gift certificate issuance or the applicable last load, any later card date, replacement rights and inactivity fee restrictions. Default to no expiry or inactivity fee on paid principal.
2. Obtain approval of every required disclosure surface. Section .20(c)(4) requires certain statements **on** the certificate or card. Separate terms, packaging or stickers cannot satisfy those particular placements. Qualifying promotions can require front-of-instrument wording and dates. A generic printed card may therefore fail when adding a new product over NFC. Use a separately compliant physical or electronic instrument only if the reviewed construction permits PassBook as a reference. Otherwise decline issuance.
3. For covered Washington gifts, [RCW 19.240.020–.030](https://app.leg.wa.gov/RCW/default.aspx?cite=19.240&full=true) generally prohibits expiry, fees and inactivity charges. Review narrowly defined award or charitable expiry conditions including legible disclosure. After a partial purchase preserve the residual. When it is **less than USD 5**, honor cash redemption on demand. Test 499 cents and 500 cents separately. A publicity promise to replace lost cards remains a product commitment.
4. The cash desk must extinguish the same liability once. If a disconnected gift purchase could strand 499 cents that neither the customer nor the desk can redeem safely, refuse that mode before sale. Require a single authority capable of immediately honoring the residual. An offline receipt awaiting reconciliation is insufficient for that remedy. The [USD 50 purse example](#24-stored-value-allocations-and-settlement) assumes separate program approval.
5. Review beneficiary trust and insolvency provisions under [RCW 19.240.090](https://app.leg.wa.gov/RCW/default.aspx?cite=19.240.090). Obtain treasury approval for safeguarding. Never infer a deposit insurance guarantee. Washington [RCW 63.30.010](https://app.leg.wa.gov/RCW/default.aspx?cite=63.30.010) excludes specified items including compliant gift certificates. For applicable non-payroll stored-value cards, [.090](https://app.leg.wa.gov/RCW/default.aspx?cite=63.30.090) uses a three-year period from the latest applicable issuance/load, owner interest or owner-side balance review, subject to .120. Preserve evidence of the triggering activity, owner address and legal classification. Review jurisdiction priority, due diligence, reporting and remittance before recognizing breakage.

#### Consumer accounts, linked charges and debt

- [Regulation E §1005.2](https://www.federalreserve.gov/frrs/regulations/section-10052-definitions.htm) has its own prepaid-account definition, including use across unaffiliated merchants, ATMs or person-to-person transactions subject to its detailed conditions. For covered programs, [§1005.18](https://www.federalreserve.gov/frrs/regulations/section-100518-requirements-for-financial-institutions-offering-prepaid-accounts.htm) requires review of acquisition disclosures, history, unauthorized transactions, verification and error resolution. Under the alternative to statements, support telephone balance access, at least 12 months of electronic history and 24 months of written history on request. Assign dispute clocks and any provisional credit to the responsible institution.
- For recurring preauthorized electronic debits under [§1005.10](https://www.federalreserve.gov/frrs/regulations/section-100510-preauthorized-transfers.htm), capture signed or similarly authenticated authorization, furnish a copy, support stop-payment rights and generally give ten days' written advance notice of varying transfers unless an applicable alternative is agreed. Do not apply a recurring mandate to an unrelated individual purchase. Review [ROSCA §8403](https://uscode.house.gov/us/usc/t15/s8403/) for online negative options, including material terms before collecting billing information, informed consent and simple cancellation. For the gym also check [Washington health studio contract, cancellation and refund rules](https://app.leg.wa.gov/RCW/default.aspx?cite=19.142&full=true). Disabling a tap credential cannot cancel billing by itself.
- Require acquirer and assessor review of the applicable PCI DSS version, merchant validation, hosted checkout integration, service-provider scope and annual provider monitoring. [PCI SSC FAQ 1092](https://www.pcisecuritystandards.org/faqs/1092/), [1312](https://www.pcisecuritystandards.org/faqs/1312/) and [1580](https://www.pcisecuritystandards.org/faqs/1580/) address outsourcing and security-impacting services. PassBook stores no PAN, track data, payment PIN or [verification code](https://www.pcisecuritystandards.org/faqs/are-merchants-allowed-to-request-card-verification-codes-values-from-cardholders/). Keep tokens scoped to authorized processor accounts.
- Review deferred collection for credit, underwriting, licensing, adverse action, disclosures, collection practices and unfair treatment. Check [Regulation B](https://www.federalreserve.gov/frrs/regulations/section-10022-definitions.htm), [Regulation Z](https://www.federalreserve.gov/frrs/regulations/section-10262-definitions-and-rules-of-construction.htm), [federal collector scope](https://www.ftc.gov/legal-library/browse/rules/fair-debt-collection-practices-act-text) and Washington [loan](https://app.leg.wa.gov/RCW/default.aspx?cite=31.04.015), [retail installment](https://app.leg.wa.gov/RCW/default.aspx?cite=63.14.010) and [collection agency](https://app.leg.wa.gov/RCW/default.aspx?cite=19.16.100) definitions. Until approved, the merchant bears uncollected risk without automatic fees, new-source charging, collections referral or unrelated access restrictions.

### Privacy, retention and incidents

| Trigger | Required review and evidence |
| --- | --- |
| Gym, health-site entry, concession eligibility | [Washington My Health My Data Act](https://app.leg.wa.gov/RCW/default.aspx?cite=19.373&full=true) can reach health inferences, identifying biometrics and revealing location. Assess each purpose and exemption. Avoid health inference and health-site geofencing. For covered processing require applicable policy, processor contracts and controls, distinct collection and sharing consent unless an exception applies, withdrawal, access, deletion and appeal. Prohibit sale by design. |
| Photos, biometrics and tracking | Keep attended photo comparison separate from template enrollment. [Washington's biometric statute](https://app.leg.wa.gov/RCW/default.aspx?cite=19.375&full=true) has specific exclusions, including photos and data generated from them. Other laws use different definitions. Assess [California privacy rights](https://cppa.ca.gov/faq) and each other launch state before reuse or analytics. |
| Government transit operator | [RCW 42.56.330(5)](https://app.leg.wa.gov/rcw/default.aspx?cite=42.56.330&lang=en) addresses identifiable fare-media use and limited disclosures, including payer fraud prevention. Treat trip histories as restricted. Route records requests to the agency. For City of Seattle acquisitions obtain a [surveillance ordinance determination](https://seattle.gov/tech/data-privacy/surveillance-technology) where relevant. |
| Children and student credentials | Determine [COPPA](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions) coverage for child-directed online services or actual knowledge of users under 13. Require guardian authority, applicable parental consent and deletion limits. Determine [FERPA](https://studentprivacy.ed.gov/ferpa) applicability and [school-official conditions](https://studentprivacy.ed.gov/faq/are-there-any-limitations-what-education-records-may-be-disclosed-community-based-organization). No independent advertising or cross-school profiles. |
| Clinical or financial processing | Test [HIPAA covered entity and business associate status](https://www.hhs.gov/hipaa/for-professionals/covered-entities/index.html), contractual obligations and [FTC health breach rule](https://www.ftc.gov/business-guidance/resources/health-breach-notification-rule-basics-business) scope separately. Review [FTC Safeguards Rule](https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know) applicability to each nonbank activity. |
| Incident | Track discovery time, custody, compromised data and key access. Under [RCW 19.255.010](https://app.leg.wa.gov/rcw/default.aspx?cite=19.255.010), assess immediate custodian escalation, covered consumer notice without unreasonable delay and generally within 30 calendar days, plus attorney-general notice within 30 days where over 500 residents require notice. Check exceptions, separate [agency obligations](https://app.leg.wa.gov/RCW/default.aspx?Cite=42.56.590) and shorter contractual clocks. |

#### Integrate with existing controls

1. Register new personal data in `src/shared/privacy/data-classes.ts`, with the existing `src/worker/modules/retention/policy.ts` resolvers and `holds.ts:placeHold`. The current seven configurable classes cannot stand in for mandatory financial, credential or health schedules. Assign each field a purpose, responsible party, retention trigger, minimum, maximum, exception and deletion proof. Isolate identifiers from necessary journal entries.
2. Extend `src/worker/modules/data-requests/service.ts:createDataRequest`, `export.ts:writeSubjectExport`, `erasure-plan.ts` and `scrub.ts:runScrub` for new scopes. Apply verified authority even for guests and dependents. Include card, reader, provider, object storage and backup disposition. For covered Washington health requests track the 45-day response period, conditional extension, recipient deletion and backup limit of six months from authentication. An absent card cannot be remotely erased. Revoke and record the residual honestly.
3. Preserve limited evidence for the applicable period. [Regulation E §1005.13](https://www.federalreserve.gov/frrs/regulations/section-100513-administrative-enforcement-record-retention.htm) generally requires at least two years from the required action or disclosure, with investigation and proceeding holds. Where applicable, [31 CFR 1022.420](https://www.ecfr.gov/current/title-31/subtitle-B/chapter-X/part-1022/subpart-D/section-1022.420) requires provider access to transaction records for five years. [Section 1022.210](https://www.ecfr.gov/current/title-31/subtitle-B/chapter-X/part-1022/subpart-B/section-1022.210) measures required identification records over five years from last use for providers and from sale for sellers. None establishes a blanket retention period for door histories.
4. Reconcile `migrations/0101_trust_pack.sql` retention and request records, `retention/receipts.ts:verifyChain` and `org-lifecycle/repo-plan.ts` before purge. Keep the retention receipt distinct from payment evidence. `migrations/0306_agreements.sql` makes `scan_agreement_acceptances` cascade with passes and versions. The encryption and retention fields in `0487_agreement_signature_keys.sql` leave those relationships intact. Reuse `scan-agreements/service.ts:publishVersion` concepts for terms, but preserve required payment authorizations and disclosures independently. Test pass transfer, deletion, closure and legal hold with unresolved refunds.

### Trusted identity and signatures

Use the [identity proofing](https://pages.nist.gov/800-63-4/sp800-63a/proofing/) and [federation](https://pages.nist.gov/800-63-4/sp800-63c/Federation/) guidance for evidence and trust agreements. Private assurance cannot confer government recognition. For example, a concession operator must check [Washington's acceptable forms of ID](https://app.leg.wa.gov/WAc/default.aspx?cite=314-11-025) before relying on age. A private `age_over_21` assertion alone should never authorize an alcohol sale.

For [personal signatures](#27-personal-signing-and-service-authentication), assess [E-SIGN §§7001–7003](https://uscode.house.gov/us/usc/t15/chapter96.html) and [Washington UETA](https://app.leg.wa.gov/RCW/default.aspx?cite=1.80&full=true). Preserve attributable intent, signer authority, exact document version, evidence of consent to electronic dealings and an accessible reproducible copy. When law requires written consumer information, review affirmative consent, paper options, withdrawal, access capability and retention. Check transaction exclusions, agency-specific acceptance and any witness or notarization requirements. Confirm legal capacity and any prescribed identity independently of signature verification.

### Cross-border launch constraints

- **EU payments.** [EBA/GL/2022/02 §§1.4–1.7 and 6](https://www.eba.europa.eu/sites/default/files/document_library/Publications/Guidelines/2022/EBA-GL-2022-02%20GL%20on%20limited%20network%20exclusions/1027516/Final%20report%20on%20draft%20Guidelines%20on%20the%20limited%20network%20exclusion%20under%20PSD2.pdf#page=19) allows for multiple independently restricted PSD2 Article 3(k) instruments on one means of payment. It directs supervisors against mixing an excluded instrument with one inside PSD2 scope there. [EBA Q&A 2022_6481](https://eba.europa.eu/single-rule-book-qa/qna/view/publicId/2022_6481) addresses physical and digital carriers. Block such mixing even across separate AIDs pending advice on the actual linked-reference and open-loop constructions. Review the EUR 1 million notification threshold over 12 months, [e-money issuance and redemption](https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A02009L0110-20180113), local implementation, SCA and successor rules at launch. Assess [UK FCA requirements](https://www.fca.org.uk/firms/limited-network-exclusion) separately.
- **EU identity and data.** Assess [GDPR territorial scope](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_3_2018_territorial_scope_after_public_consultation_en_1.pdf) for establishment, offering services or monitoring in the Union. Document lawful basis, special categories, actors, impact assessment, rights, processor contracts, [transfer controls](https://www.edpb.europa.eu/sme/be-compliant/international-data-transfers_en) and applicable [72-hour supervisory notification](https://www.edpb.europa.eu/sme/assess-the-risks/data-breaches_en). For a qualified signature under [eIDAS Articles 3 and 25](https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A02014R0910-20241018), require the qualified certificate, qualified signature creation device and trust-service evidence. An ordinary PassBook CA or PIV applet cannot confer qualified status.

---

## 27. Personal signing and service authentication

**Recommendation.** Offer a separately issued, dual-interface private PIV-compatible signer with a licensed applet and a supported certificate authority (CA). Use it for documents and exceptional approvals. Default to WebAuthn through the identity provider for account authentication. A person can link these credentials to one account while maintaining independent keys and revocation.

A card without a trusted display cannot prove what the user saw. The product therefore needs a trusted signing client under the user's control. A staff scanner, merchant POS or public kiosk cannot act as that client. For high-consequence operations requiring independent confirmation of the bytes, use an independently verified display and approval path or decline the operation.

### Privacy determines the form factor

[SP 800-73-5 Part 1 Table 2](https://csrc.nist.gov/pubs/sp/800/73/pt1/5/final) permits contactless reading of the PIV cardholder unique identifier (CHUID) and the card-authentication certificate without prior pairing. These can link visits even with a random RF UID. A reader outside PassBook can select a public AID. PIV secure messaging on the signing operation cannot prevent that disclosure.

| Choice | When to use it | Cost and failure boundary |
| --- | --- | --- |
| Separate PIV-compatible card or token | Default for external certificates, desktop interoperability and optional [VCI](#28-piv-over-nfc-and-the-virtual-contact-interface) | Another item to carry. Never present it as the rink, gym or transit credential. |
| PIV on the everyday card, contact only | Optional if policy and actual hardware **disable PIV selection on RF**, including after resets or updates | Gives up direct NFC signing. Requalify middleware, privacy and isolation with every co-resident applet. |
| PIV always discoverable on the everyday card | Reject for a general multi-organization product | A pairing code protects several certificate objects but leaves other correlators accessible. Separate it even when PassBook software never probes PIV. |
| Custom signing applet | Only for a controlled private ecosystem requiring strong reader authorization or a restricted approval format unavailable from licensed providers | Separate package, CAP, AID, security domain, key ACL, PIN counter and evaluation. Requires client middleware and verifier distribution. A standards-shaped signature alone does not establish PIV interoperability. |
| First-party presentation key or FIDO credential as document signer | Reject | Different consent, identity disclosure, certificate policy, key usage and signed inputs. |

A normal admission transaction cannot activate a signing intent, obtain certificate data, trigger PIN entry or call a generic sign function. If the platform auto-selects PIV, terminate or reselect only the intended admission application under the ordinary reader policy, without reading PIV objects. No PIV middleware on common-use admission stations. A shared issuance workstation isolates its signing reader from the scanner process, OS auto-login and unrelated applications.

### Who attests to what

- The registration authority verifies the person at the level required by the relying party. It records the proofing method, evidence reference, consent, audience, expiry and reviewer. Card possession, payment, membership and verified email are insufficient for a verified civil name.
- The CA issues a certificate under an agreed policy after proofing and proof of possession. Minimize subject fields and extensions. Avoid account UUIDs, membership identifiers, photographs, birth dates, email and employee numbers unless required. A single public certificate is correlatable wherever disclosed. For incompatible audiences use separate credentials or a different, pairwise identity proof.
- The token protects the private key. A signed certificate request demonstrates possession. Hardware origin needs issuer-witnessed generation or verifiable attestation bound to the requested public key, approved firmware and policy. For example, [Yubico PIV attestation](https://developers.yubico.com/PIV/Introduction/PIV_attestation.html) is vendor-specific. Verify its chain and origin claim, and isolate device identifiers. Do not presume another applet supports it.
- Each verifier controls its accepted trust anchors, assurance, purpose, allowed algorithms, validation time and revocation policy. A private CA works for consenting tenants with an authenticated trust-list deployment. Membership in a government trust framework requires its proofing, issuer oversight, technical profiles, validation and a relying-party agreement. [PIV-I](https://www.idmanagement.gov/university/pivi/) has its own federal PKI requirements. A private PIV-compatible card confers no government status.

### Enrollment, renewal and loss

1. Require a fresh same-user strong session, verified proofing, informed disclosure and the chosen CA policy. Bind a one-use enrollment request to the intended user, token instance, key role, relying scope, policy revision, expiry and fresh challenge. Reserve the token under dual-control issuance authority. Keep issuer administration secrets off the user's device.
2. At an approved **contact** station, the issuer card-management system configures pairing, an individual PIN and a separate unblock process. Generate the non-exportable P-384 digital signature key in `9C` on the secure controller. Require fresh cardholder verification for every use. Generate an independent `9A` authentication key only where needed. Omit key-management `9D` unless a separately planned encryption service requires it. Record an attested or witnessed public-key fingerprint.
3. Build a [PKCS#10 request](https://www.rfc-editor.org/rfc/rfc2986.html) under the issuer profile. The holder authorizes its proof of possession. Bind the enrollment challenge in the approved CA transaction. Check subject, public key, certificate policy, serial, key usage, extended usage if present and lifetime against the request. Reject a mismatched certificate. Use a document-specific signing profile agreed with the CA. No CA signing, TLS server or decryption rights on `9C`.
4. The issuer installs the leaf in `5FC10A`, makes intermediates available and provisions secure messaging credentials if selected. Read back the certificate and perform a fresh challenge with the intended key on every promised interface. Activate only after verification. On lost acknowledgement, compare actual public key and issuer records before any retry. Quarantine unknown key origin. Never automatically regenerate over an active key.
5. Renew before expiry. Recheck proofing, consent, firmware and issuer policy. Prefer a new key. A PIV application has a single active `9C` slot. For continuity use separate stock and atomically switch the accepted key generation in PassBook, then retire the old one. For an in-place rekey schedule downtime. Retain old public certificates, signed artifacts and validation evidence as required. The old private signing key is irrecoverable by design.
6. On loss, disable local trust and pending requests immediately, submit CA revocation with reason and time, propagate deny lists and notify the user independently. Verify revocation publication. Recover the account through an independent bound factor or re-proofing, issue a new key and require reenrollment. Never escrow or clone signing keys. Investigate signatures near the compromise time independently of card replacement. Apply [NIST SP 800-63B-4 lifecycle guidance](https://pages.nist.gov/800-63-4/sp800-63b.html).

### A user signs a PDF

The rink sends a rental waiver. The signing client fetches the final document, identifies the requester and the recipient, shows every page and identifies the certificate and attributes to be disclosed. The user explicitly chooses **Sign**. An existing waiver, accepted terms flag or tap for equipment cannot imply signing consent.

1. Freeze the exact PDF revision and validate structural constraints and prior signatures. Reject ambiguous parsing, prohibited edits, active content, hidden revisions or external content the viewer cannot render faithfully. Use the same bytes for preview and signing. Prepare the final signature field, revision and `/Contents` reservation once. The `/ByteRange` covers the entire revision except that reservation. Freeze all appearance and date fields.
2. Use [ETSI EN 319 142-1 V1.3.1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf) baseline PAdES with `/SubFilter /ETSI.CAdES.detached`. Set the PDF `/M` claimed time. Omit the CMS `signing-time` attribute. Compute the document digest over the byte ranges. The digest is the `message-digest` attribute in CMS, alongside `content-type=id-data` and [SigningCertificateV2](https://www.rfc-editor.org/rfc/rfc5035.html) identifying the leaf.
3. Encode the signed attributes once. Sign the digest of their DER `SET OF` encoding, including the set tag and length per [RFC 5652 §5.4](https://www.rfc-editor.org/rfc/rfc5652.html#section-5.4). The embedded context-specific `[0]` tag is excluded from this calculation. The P-384 PIV operation receives a 48-byte SHA-384 digest. An adapter that hashes internally receives the attributes themselves. A digest of the PDF alone would sign the wrong input.
4. Verify the card result locally. Assemble detached CMS with issuer intermediates, fill the reserved space and validate the complete PDF through a second implementation. On overflow regenerate the document revision and obtain **fresh approval**. Preserve prior revisions. Release or upload only the checked output, with a durably recorded request reference and consent receipt.
5. Prefer PAdES B-T with a trusted [RFC 3161](https://www.rfc-editor.org/rfc/rfc3161.html) timestamp. For enduring records add certificate and status data for B-LT, then document timestamps and scheduled archival renewal for B-LTA. Validate timestamp authority trust separately. [European Commission DSS](https://ec.europa.eu/digital-building-blocks/DSS/webapp-demo/doc/dss-documentation.html) is a reference for external signing and validation. Use a maintained local library or contracted service under data-processing terms. Never upload user documents to a public demonstration site.

#### Personal phone

Start in the portal and hand off a short-lived, single-use reference to the dedicated native signer. Authenticate the app and user separately. The reference carries no document or authority by itself. The client retrieves the signed request, verifies audience and revision, renders and computes locally. After review the user holds the card to the phone, completes [pairing and fresh PIN](#28-piv-over-nfc-and-the-virtual-contact-interface) and waits for verified completion. Pre-fetch the expected leaf and policy when possible. If certificate review needs the card first, use two taps with a second certificate check. A contact-only card needs qualified contact hardware. On timeout cancel the channel. Never bypass cardholder verification with a device unlock.

#### Desktop

Use a signed companion or integrated document application. Acquire the correct token by key role and expected certificate fingerprint. Windows can use CNG with the approved minidriver, macOS a CryptoTokenKit-backed identity, and Linux or a compatible PDF application a PKCS#11 provider over PC/SC. Test whether each provider enforces fresh verification, handles PIN cancellation, supports the chosen curve and selects `9C`. Disable automatic certificate selection and inherited consent.

For [PKCS#11](https://docs.oasis-open.org/pkcs11/pkcs11-spec/v3.1/os/pkcs11-spec-v3.1-os.html) honor `CKA_ALWAYS_AUTHENTICATE` and context-specific authentication where exposed. `CKM_ECDSA` consumes a digest and returns fixed-width `r || s` (96 bytes for P-384). Convert once to strictly parsed ASN.1 DER for CMS. PIV's native `GENERAL AUTHENTICATE` already returns DER. A hash-and-sign provider must never be fed a pre-hash as if it were the document. The web origin gets a completion receipt, never a general-purpose signing handle.

### Structured approvals and login

For an exceptional, auditable instruction use detached CMS over one deterministically encoded [CBOR](https://www.rfc-editor.org/rfc/rfc8949.html#section-4.2) document. This keeps the certificate policy and independent verifier from the PDF flow while removing the PDF container. The card signs the CMS signed attributes. An ordinary authenticated UI approval can remain an existing workflow without PKI.

Synthetic diagnostic notation for a single decision over an equipment agreement follows. Numeric labels are local to this version. Times are integer milliseconds. UUIDs are synthetic. Digests and nonce are fixture values.

```text
{
  1: "passbook.approval.v1",
  2: "https://passbook.mobile",
  3: "01900000-0000-7000-8000-00000000000a",
  4: "01900000-0000-7000-8000-00000000000b",
  5: "rental.accept",
  6: "locker-17",
  7: 4,
  8: h'000102030405060708090a0b0c0d0e0f',
  9: 1790000000000,
  10: 1790000300000,
  11: h'000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
}
```

Bind version, audience, organization, request ID, action, resource, resource version, nonce, issue and expiry times and SHA-256 of the exact terms. The server pins user, credential generation, policy and expected leaf to this request. Derive the displayed decision from decoded fields and the matching terms, reject unknown labels and non-canonical bytes, and consume once against current state and authority. A second submission of the same result returns the same receipt. Changed intent needs a different request. A signed statement cannot itself grant an unauthorized action or a bank authorization.

For account login use a separately enrolled, certified FIDO2 authenticator and [WebAuthn](https://www.w3.org/TR/webauthn-3/). At the relying party verify origin, RP ID, fresh challenge, credential binding, signature, presence and required user verification. Bind another recovery factor independently. If an enterprise service already trusts the CA, use its PIV `9A` client-certificate flow, such as [mutual TLS](https://www.rfc-editor.org/rfc/rfc8446.html), then federate the result through the IdP. Neither a FIDO assertion nor a successful `9A` authentication is a signed document.

### Repository and transaction boundary

**Existing on both inspected trees.** `src/worker/modules/identities/resolver.ts:createIdentityResolver` and `src/passkit/sign/index.ts:signPass` serve pass issuance with Apple material. `signing_identities`, `auth_identities` and personal certificates have different subjects. `src/web/portal/approval-page.tsx:ApprovalPage` displays scanner override receipts. `src/shared/contracts/reader-bridge.ts:ReaderIntent` and `isApduAllowed` mediate reader actions. Keep their purpose unchanged.

**Proposed.** Integrate `src/web/portal/account-page.tsx` with new certificate and signing views via `src/web/portal/api.ts`. Mount `src/worker/modules/certificates/routes.ts` in `src/worker/app-routes-tenant.ts` before the general `/api/v1/me` mount. Use `src/shared/contracts/certificates.ts`, `service.ts` and `repo.ts`. Require `src/worker/platform/auth.ts:requireStrictSession`, CSRF and a fresh, same-user IdP step-up using `auth/oidc-handlers.ts` and `auth/step-up.ts`. The ordinary `me/routes.ts` holder guard admits email links. Do not rely on it for key enrollment or release. No scanner, tenant API key or delegated admin may impersonate the signer.

| Operation | Durable decision |
| --- | --- |
| `/api/v1/me/certificates` | `personal_certificates` stores issuer, unique issuer/serial, role, generation, fingerprint, user, expiry, encrypted certificate reference and lifecycle. No raw private key, PIN, PUK or pairing code. |
| `/api/v1/me/signing-requests` | `signing_requests` pins one immutable request, optional org scope, key generation, exact bytes or sealed reference, audience, challenge, policy, expiry and state. The signer verifies an issuer-authenticated manifest before display. |
| Completion | `signature_receipts` uniquely references the request with artifact digest, validation state and evidence pointer. In one guarded D1 batch recheck account, key, request and org authority, apply any approved local effect, consume the request and audit. Stage encrypted objects separately and expire orphaned uploads. |
| CA, revocation or timestamp call | Record durable intent, use provider idempotency and retrieve status on uncertain outcomes. No distributed transaction. Queue retries of publication or delivery only. Never retry the user's signing operation in a job. |

Minimize evidence. Default to local document custody. If server verification needs exact content, require explicit transfer consent and process under the named recipient's encrypted storage and retention policy. If bytes stay private, return a local signature without asserting that the server validated the document. Keep proofing evidence, full certificates, document digests and identity-bearing metadata out of general logs and webhooks.

### Offline and independent validation

Offline creation is possible with a trusted client, enrolled card, cached policy, applicable trust chains and a reliable clock. Produce a B-B signature and encrypted local journal. When status is stale, allow local draft signing only if policy permits unresolved status. Block release and dependent actions until status is checked. A later timestamp proves existence by that later instant. It cannot establish an earlier signing time or repair a revoked key. Decline time-critical signing that requires fresh online evidence. Keep offline structured decisions pending until timely server acceptance against the original nonce and state.

If the card response was lost the card may have signed without the client obtaining the result. Terminate the session and require new consent. If the response was journaled but upload acknowledgement was lost, query by request ID and resubmit only the identical signed artifact. Quarantine inconsistent duplicates.

An independent verifier must reconstruct the signed revision, check permitted subsequent changes, verify content and attribute digests and signature, then evaluate the [X.509 path](https://www.rfc-editor.org/rfc/rfc5280.html), key usage, policies, time, [OCSP](https://www.rfc-editor.org/rfc/rfc6960.html) or CRL evidence and timestamps under its own trust store. Report integrity, signer trust, status freshness and allowed changes separately. Use [ETSI EN 319 102-1](https://www.etsi.org/deliver/etsi_en/319100_319199/31910201/01.04.01_60/en_31910201v010401p.pdf) outcomes, including indeterminate. Retain the signed bytes, chain and evidence so verification need not call PassBook.

If Acrobat does not trust the CA, a correct cryptographic signature can still show an unknown identity. Distribute trust anchors through managed channels to known relying parties or contract with an issuer recognized by the target application, such as one covered by [Adobe trust lists](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/manage-trusted-identities-and-trust-lists/trust-services.html). Never prompt a recipient to trust an embedded root automatically.

Before launch have counsel review document class, notice, consent, attribution, retention and exceptions under [US E-SIGN](https://uscode.house.gov/us/usc/t15/chapter96.html) and applicable local law such as [Washington RCW 1.80](https://app.leg.wa.gov/rcw/default.aspx?cite=1.80&full=true). EU qualified signing requires the appropriate qualified certificate, qualified signing device and trust-service arrangement under [eIDAS Articles 3, 25 and 28–32](https://eur-lex.europa.eu/eli/reg/2014/910). Neither applet compatibility nor PDF conformance confers that status.

---

## 28. PIV over NFC and the Virtual Contact Interface

**Decision.** Qualify a dedicated dual-interface signing card before offering this function on a multi-application card. Require a working contact path. Enable NFC only for the exact card, personalization, reader, operating system and middleware combination that passes the fresh-signature test below. A vendor can meet a VCI requirement without enabling the signing key over that interface.

### What the standards actually permit

[FIPS 201-3 §4.2.2.4](https://pages.nist.gov/FIPS201/frontend/) requires the PIV digital signature private key to originate on the card and stay there. If present, it works on contact. The issuer **may** make its operations available on the virtual contact interface (VCI). Plain contactless operation is forbidden for that key. Explicit user action is required for every signature.

VCI is a **security condition on each protected command**, carried over contactless ISO-DEP. It requires PIV secure messaging, a Discovery Object declaring VCI, and verification of a pairing code unless the issuer explicitly waives pairing. Cardholder verification is a further check for the operation. A Bluetooth bond, a reader's secure element, a passcode on the phone and a GlobalPlatform management channel each solve different problems.

The production interoperability baseline is [SP 800-73-5 Part 1 §§2.2, 3.2.1, 3.3.2, 5 and Tables 1–5](https://csrc.nist.gov/pubs/sp/800/73/pt1/5/final), [Part 2 §§3–4, Appendices A.4 and A.6](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-73pt2-5.pdf), [Part 3 client API](https://csrc.nist.gov/pubs/sp/800/73/pt3/5/final) and [SP 800-78-5 Tables 1 and 8–10](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-78-5.pdf). The [revision 6 working drafts](https://pages.nist.gov/piv-standards/) are a separate [post-quantum evaluation](#29-hardware-backed-post-quantum-signing).

| Object or operation | Bare RF | With VCI and required policy |
| --- | --- | --- |
| Discovery `7E`, CHUID, card-authentication certificate | Readable when present | Treat as linkable even if other identifiers rotate |
| Card authentication `9E` | Available without holder verification | Use the distinct card-authentication path. FIPS 201-3 §4.2.2.2 excludes the asymmetric key from VCI. |
| Secure messaging key `04` and signer material | Establish protected session | Separate from the user's signing certificate |
| PIV authentication, signature and key management certificates, including `5FC10A` | Denied | Read under VCI, subject to availability. Certificate access by itself proves no private key operation. |
| Cardholder face and fingerprint data | Denied | VCI plus PIN. PassBook will request neither. |
| Authentication `9A` or key management `9D` | Denied | Issuer-enabled, with PIN or permitted on-card biometric comparison (OCC) |
| Digital signature `9C` | Denied | Issuer-enabled, immediately preceded by fresh PIN Always or OCC Always verification |
| Change PIN | Denied | Requires the supported PIN profile and current PIN. Use the issuer application. |
| PUK retry reset, `PUT DATA`, `GENERATE ASYMMETRIC KEY PAIR` | Denied | Contact administration only in this profile, per Part 2 Table 2 |

The mobile user can sign with an already enrolled key. Standard PIV NFC cannot complete issuer key generation and certificate installation. A separate issuer management protocol would require its own authorization, evidence and certification review. Preserve a full-size contact reader for issuance, unblock and recovery.

### Negotiation and one signature

Target P-384 `9C` with SHA-384 and cipher suite CS7. Accept a separately qualified P-256/SHA-256 profile where relying software requires it. Never change algorithm during an attempt. CS2 (`27`) uses P-256 and AES-128. CS7 (`2E`) uses P-384 and AES-256. If `9C`, `9D` or a retired key-management key uses P-384, VCI requires CS7, including when the applet also has smaller keys.

1. A trusted signer obtains explicit signing intent, finalizes the document bytes and owns the RF session exclusively. Start from a known reset. Select PIV by AID `A000000308000010000100`. A right-truncated selection without `0100` is also defined. Check the returned full AID and algorithm template `AC`. Require exactly one supported secure messaging suite indicator. An OS selection of PIV says nothing about VCI.
2. Read Discovery `7E`. In the first byte of `5F2F`, mask `08` declares VCI and `04` waives pairing. Procure `48 00` for a PIV application PIN with required pairing and no Global PIN or OCC. Reject unexpected policy, absent objects, unsupported suites and inconsistent responses. Do not send a PIN as a discovery probe.
3. Use a maintained Part 2 §4 provider for the specified OPACITY-based exchange. `GENERAL AUTHENTICATE` uses the negotiated suite and key `04`. The host uses a fresh ephemeral key. Verify the card verifiable certificate (CVC), any intermediate CVC, the content-signing certificate path to a pinned issuer trust anchor, profile fields and the card's key confirmation. Check applicable validity and revocation policy **before** sending user secrets. A signer certificate read from the same card cannot establish trust on its own.
4. Keep the confirmation, encryption, command MAC and response MAC keys, separate chaining values and encryption counter within the provider. Wrap logical commands and responses before fragmentation per §4.2. Require authenticated response status (`99`) and checksum (`8E`), plus encrypted data (`87`) when applicable. A successful outer status alone is insufficient. On counter uncertainty, malformed chaining or authentication error, discard the session.
5. Submit `VERIFY` for reference `98` inside secure messaging. The issuer supplies a random eight-decimal-digit pairing code, encoded as eight ASCII bytes. It establishes the VCI condition and has no standard retry counter. Rate-limit locally, never guess, and stop on `6300` or malformed input. Issue the code separately. Allow encrypted, user-bound storage on a personal device only with consent. On a shared workstation keep it transient. Re-verify on each new session.
6. Read the signing certificate under VCI, match the intended key and validate its chain and usage. Finalize the [signed attributes and document preview](#27-personal-signing-and-service-authentication). If RF cannot be held through review, cache only the reviewed request and intended certificate fingerprint, then require another tap, fresh channel and certificate match.
7. After final approval submit protected `VERIFY` for the PIV application PIN (`80`), immediately followed by protected `GENERAL AUTHENTICATE` for `9C`. Forbid intervening certificate reads or polling APDUs. The standard PIN is 6–8 decimal digits, padded on the right with `FF` to eight bytes. Never cache, log or automatically repeat it. `63Cx` reports remaining retries. `6983` over RF can mean the contactless intermediate retry floor has been reached, even with contact retries left. End and direct the user to the trusted contact path.
8. Validate the protected response and verify the DER-encoded ECDSA signature against the exact request before release. Clear authorization, destroy transient keys and release/reset the reader. A new signature needs new approval and PIN. Removal and loss of field require fresh channel establishment. Selecting PIV again while already selected preserves security indicators under §3.1.1. It cannot stand in for a reset.

#### Synthetic interoperability fixture

These are a Discovery Object and the **inner** P-256 signing data, before mandatory secure messaging on RF. The digest is a sequence of 32 synthetic octets for framing tests only. Part 2 Appendix A.4 defines signature generation. Appendix A.6 demonstrates VCI with **9A**, so that example alone cannot prove 9C support.

```text
Discovery
7E 12 4F 0B A0 00 00 03 08 00 00 10 00 01 00 5F 2F 02 48 00

INS=87 P1=11 P2=9C   data length 38 bytes
7C 24 82 00 81 20
00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F
10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 1E 1F
Response data   7C <len> 82 <len> <DER SEQUENCE of INTEGER r, INTEGER s>
```

For the production profile `P1=14`, the SHA-384 digest is 48 bytes and the inner data starts `7C 34 82 00 81 30`. Use the provider's DER parser and require a mathematically valid signature. COSE needs fixed-width coordinates, CMS needs DER.

### Procurement evidence on 26 December 2026

The [NIST PIV application validation list](https://csrc.nist.gov/Projects/nist-personal-identity-verification-program/validation-lists/piv-card-application-validation-list) records specific tested configurations. Separate evidence is needed for the cryptographic module, issuer configuration, exact transaction and end-to-end user interface. No PassBook hardware test was performed.

| Exact candidate | What the evidence supports | Fresh 9C over NFC verdict |
| --- | --- | --- |
| IDEMIA ID-One PIV 243 on Cosmo X | [NPIVP 50](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details50PIVApp50.pdf) covers `9C`, secure messaging and both VCI modes. [CMVP 5024](https://csrc.nist.gov/projects/cryptographic-module-validation-program/certificate/5024) covers the identified NPIVP and CIV configurations. | **Preferred RFQ**. Require fresh signing proof in the ordered CIV profile. The test sheet lists capabilities separately. |
| Thales IDPrime PIV 4.1 FIDO2.1 on IDcore3230 | [NPIVP 54](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/cert-54-test-summary-npivp-thales-idprime-pivv4-1.pdf) tests VCI and `9C`. [4.0 report](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details52PIVApp.pdf) covers a different version. | **Alternative RFQ**. Page 2 lists some `9C=14` profiles alongside `04=27`. Request documented `04=2E` with `9C=14` per SP 800-78-5, FIDO licensing and issuer tools. |
| IDEMIA ID-One PIV 2.4.2 on Cosmo v8.2 | [NPIVP 46](https://csrc.nist.gov/CSRC/media/Projects/NIST-Personal-Identity-Verification-Program/images-media/Details46PIVApp.pdf) plus HID pairing support below | **Middleware reference**. Check availability, support term and present certification before any procurement. |
| ZTPass PIV Applet 2.0 FIDO2.1 on NXP P71D600 | [NPIVP 51](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details51PIVApp.pdf) lists `9C` but reports no secure messaging test. | **Unproven**. No inference to VCI or a blank J3R452. |
| Cryptnox multi-application card | [CLI v1.3 profile restrictions](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) put protected keys on contact. `ms-logon-nfc` opens PIN and `9A`. | **No** in the documented profiles for `9C`. NFC administration or Windows logon is insufficient. |
| Swissbit iShield Key 2 Pro MIFARE `PK2000IA0000E-2002-1BB-SBB` | [Data sheet](https://www.swissbit.com/data/iShield_Key2/Data_sheet_iShield-Key-2-Series.pdf) lists PIV over USB/NFC, FIDO2 and DESFire EV3. | **Unproven** for `9C` on NFC and VCI. This is a USB token. |
| YubiKey 5C NFC | [Vendor PIV support](https://developers.yubico.com/PIV/Introduction/YubiKey_and_PIV.html) includes signing over NFC. [5.7.x FIPS models](https://docs.yubico.com/hardware/yubikey/yk-tech-manual/yk5-fips-140-3.html) require SCP03 or SCP11 for NFC PIV operations. | **Vendor-supported private PIV path** on eligible configuration, subject to PIN and client support. No VCI claim. A useful [USD 58 retail comparator](https://www.yubico.com/us/product/yubikey-5-series/yubikey-5c-nfc/). |
| Blank Java Card, EV3C combination, [OpenFIPS201 v1.10.2](https://github.com/makinako/OpenFIPS201), or standalone DESFire | An open card needs an installed applet. This reference applet excludes VCI and OPACITY. DESFire alone has no PIV runtime. | **No qualifying VCI path as supplied**. Basic and TrueTags have none either. |

#### Exact request to suppliers

Request **dual-interface Cosmo X FIPS hardware `09A4D1`, firmware `418424`, CIV FIPS `612432XX00`, ID-One PIV 243** as identified in [security policy Tables 2–3](https://csrc.nist.gov/CSRC/media/projects/cryptographic-module-validation-program/documents/security-policies/140sp5024.pdf). Require the vendor's mapping to orderable part number, underlying silicon and mask, operating system build, applet binary and personalization manifest. Resolve all `XX` digits. Do not purchase against this pattern alone. Request a priced Thales alternative against the same acceptance criteria.

Verify that the actual DER leaf and required fields fit `5FC10A`. Part 1 Table 8 gives a 1,857-byte container minimum. Specify additional capacity for the issuing profile when needed. Require evidence for on-card, non-exportable `9C` P-384, CS7, issuer-provisioned CVC chain, mandatory pairing and PIN Always, retry limits, contact CMS and per-card administration, enrollment, certificate renewal, revocation and support lifecycle. Obtain Windows, macOS, Linux and mobile client licenses, distribution terms, qualified readers, logs of the tests below and written rights over issuer keys. Confirm export, personalization, volume and support costs by quote.

[IDEMIA's family sheet](https://na.idemia.com/wp-content/uploads/2025/08/ID-One-PIV_TechSpecs_2025-08.pdf) advertises optional DESFire for CIV. Require written evidence of generation, memory partition, AID routing, management and key ownership, signed CAP installation rights and continued applicability of certifications with every additional applet. Assume none. Part 1 Table 2 footnote 8 precludes sharing the on-card-generated signing key between two chips splitting PIV contact and RF. Both PIV interfaces must reach the same secure controller. A physically separate DESFire component does not solve that requirement.

### Client paths

| Host or transport | What to use | Qualification boundary |
| --- | --- | --- |
| Windows | [Inbox PIV minidriver](https://learn.microsoft.com/en-us/windows-hardware/drivers/smartcard/windows-inbox-smart-card-minidriver), CNG/KSP or approved vendor middleware. [ActivClient 9.7](https://docs.hidglobal.com/hid-activclient-v9.7/hid-activclient/end-user/ac-console/enabling-contactless.htm) names ID-One 8.1/2.4.1 and 8.2/2.4.2 for pairing. | Windows auto-selection can occur before user code runs. Isolate the signing reader and acquire exclusive access. A recognized card does not establish VCI support. |
| Linux | PC/SC with [ActivClient for Linux 9.9](https://docs.hidglobal.com/activclient-for-linux-v9.9/ac-linux/end-user/ac-console/enabling-contactless.htm) for its listed pairings or OpenSC via PKCS#11 | [OpenSC's PIV driver](https://github.com/OpenSC/OpenSC/blob/master/src/libopensc/card-piv.c) has build-dependent VCI support. Test a pinned release with secure messaging, EC and required crypto library support, pairing and issuer trust. |
| macOS | [CryptoTokenKit](https://developer.apple.com/documentation/cryptotokenkit) or isolated PC/SC signer using a qualified VCI library | [Apple's native PIV support](https://support.apple.com/en-qa/guide/deployment/depd0b888248/web) includes macOS 10.15+, iOS 16.1+ and iPadOS 16+ with appropriate CCID accessories. This does not establish built-in VCI. Avoid simultaneous middleware access. |
| iPhone | Dedicated foreground `NFCTagReaderSession` with ISO 14443 polling and declared PIV AID. Verify initial AID and use [NFCISO7816Tag](https://developer.apple.com/documentation/corenfc/nfciso7816tag) through a licensed PIV provider. | Qualify ISO command chaining, CVC validation and whole-session duration. On invalidation discard state. No ambient PIV AID in the scanner target. |
| Android | Dedicated foreground reader mode, suppress NDEF probing, connect [IsoDep](https://developer.android.com/reference/android/nfc/tech/IsoDep) on a worker thread, bound lengths/timeouts and close on pause. | Native VCI provider over ISO-DEP. No WebView PIN or reader-command bridge. |
| ACR1555U | [ACS Rev 2 reference manual v2.02](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) covers ISO 14443-4 exchange. Identify our hardware revision and obtain its matching manual before qualifying USB PC/SC PICC mode. | Host provides PIV, VCI and trusted prompts. Verify response chaining, reset and cancellation. Independently qualify bonded BLE with an authenticated, licensed transport. No full-size contact slot or assumed secure PIN entry. |

### Evidence before accepting any batch

The [NIST Special Database 33 v2 set](https://www.nist.gov/srd/nist-special-database-33) lists **USD 800** for 16 test cards. [NISTIR 8347 Appendix C Table 2](https://nvlpubs.nist.gov/nistpubs/ir/2021/NIST.IR.8347.pdf) gives useful controls. Card 4 pairs P-256 `9C` with CS2, card 5 pairs P-384 `9C` with CS7, card 8 has secure messaging without VCI and card 6 lacks `9C`. These are earlier-profile laboratory fixtures. Use isolated test trust stores and record current certificate status separately.

For each lot, firmware, host build and transport require redacted evidence of all of the following.

- Read-only discovery, exact profile match and correct channel verification. Wrong issuer, wrong pairing, missing VCI and secure-messaging-only fixtures must stop before PIN submission.
- From a cold RF activation, with no contact reader and no cached signing session, have the relying party supply a previously unseen synthetic document. Verify the resulting signature independently with the **enrolled `9C` certificate**. Record algorithm, transport, command classes and outcomes only. Show that changing one document byte invalidates verification.
- A second signature without fresh verification must fail. A new approved request with fresh PIN succeeds. Test removal immediately before and after signing, incorrect PIN and contactless retry floor on disposable fixtures. A lost response must never auto-sign again.
- Compare contact and RF public key fingerprints privately, exercise renewal and removal, and repeat with DESFire and FIDO enabled if ordered. An ordinary pass transaction must never select PIV or request its objects. Separately measure public RF linkability. If the privacy policy rules it out, supply the signer separately or disable the PIV RF interface.

---

## 29. Hardware-backed post-quantum signing

**Decision as of 26 December 2026 UTC.** Evaluate ML-DSA-65 on a separate secure controller. Qualify contact first, then NFC. Keep the [classical personal signer](#27-personal-signing-and-service-authentication) and the everyday credential independently usable. The proposed ML-DSA-65 profile has a smaller signature than ML-DSA-87 and matches one parameter set in the draft PIV profile. The relying party or issuing policy may require ML-DSA-87 instead.

**Feasible today in specific configurations.** There is evidence for on-card key generation, on-card signing, a certified hybrid signing product and vendor NFC demonstrations. No public ordering evidence reviewed establishes **one configuration** with PassBook-controlled CAP installation, DESFire EV3, PIV, VCI, a fresh contactless `9C` document signature, FIDO2 and ML-DSA. A production commitment needs evidence for the intersection. Plan for separate stock, certificates, drivers and revocation. No PassBook hardware measurements were performed.

### Final standards and sizes

[FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) specifies ML-DSA. Require the final algorithm and named parameter set. Earlier Dilithium results cannot establish compatibility. The lengths below are bytes. The last column is calculated by decoding the example PEM certificates in [RFC 9881 Appendices B and C.3](https://www.rfc-editor.org/rfc/rfc9881.html#appendix-B). Those self-signed examples illustrate encoding overhead. Actual certificate sizes depend on issuer signature algorithm, names and extensions.

| Profile | Public key | Expanded private key | Signature | Example DER certificate |
| --- | ---: | ---: | ---: | ---: |
| ML-DSA-44 | 1,312 | 2,560 | 2,420 | 3,992 |
| ML-DSA-65 | 1,952 | 4,032 | 3,309 | 5,521 |
| ML-DSA-87 | 2,592 | 4,896 | 4,627 | 7,479 |

A provider can keep a 32-byte seed internally. It is private key material. Never permit its export, import from a wallet, derivation across applications, cloud backup or reuse on a replacement. Expanded storage and peak signing RAM require separate measurements.

[ML-KEM, FIPS 203](https://csrc.nist.gov/pubs/fips/203/final) establishes a shared secret for a suitable protocol. It cannot sign an approval. [SLH-DSA, FIPS 205 Table 2](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.205.pdf) offers hash-based signatures with sizes from 7,856 to 49,856 bytes. Reconsider for a relying party that requires it. Its transport cost and lack of a demonstrated PIV path here make it a poor default for phone signing.

#### Format contract

| Final specification | PassBook rule |
| --- | --- |
| [RFC 9881, X.509](https://www.rfc-editor.org/rfc/rfc9881.html) | Use the named OIDs `2.16.840.1.101.3.4.3.17`, `.18`, `.19` for 44, 65 and 87 respectively, with absent parameters. Verify the issuer and subject algorithms separately. |
| [RFC 9882, CMS §§2–4](https://www.rfc-editor.org/rfc/rfc9882.html) | Use pure ML-DSA with empty context. For this profile hash the content with SHA-512 for the signed `message-digest` attribute. Sign the **complete DER signed attributes** under CMS rules. A generic digest-signing API is insufficient. |
| [RFC 9964, JOSE and COSE](https://www.rfc-editor.org/rfc/rfc9964.html) | For a separately negotiated COSE service use the precise COSE `Sig_structure`, protected algorithm `-48`, `-49` or `-50` respectively, and empty ML-DSA context. Use CMS for the initial document service. |
| [RFC 10073, composite ML-DSA](https://www.rfc-editor.org/rfc/rfc10073.html) and [RFC 10082, composite CMS](https://www.rfc-editor.org/rfc/rfc10082.html) | These November 2026 Standards Track profiles define specific combinations and encodings. Adopt when both provider and verifier support the same profile, hardware origin and certificate lifecycle. A vendor's hybrid byte stream needs separate conformance evidence. |

**Proposed migration.** Start with two independent credentials and independently verifiable detached CMS signatures over the same immutable approval manifest. A new manifest version adds the required algorithm set, signer certificate fingerprints and policy version to the [approval fields](#27-personal-signing-and-service-authentication). For a PDF, first finish the ordinary PAdES revision, then reference its exact bytes by digest, length and revision in the manifest. Show the final content and both requested proofs. Obtain explicit authorization for each key operation, including an additional `9C` use if the classical key signs the manifest. The detached evidence does not upgrade the embedded PDF signature profile. Preserve and verify the named revision if archival data is later appended.

The verifier requires both results, the same approved payload and the expected signer bindings, even if one result is missing from the submitted package. Verify both certificate paths, times and status independently. Store child evidence under the parent `signing_requests` record and issue one `signature_receipts` result only after all checks. Bind idempotency to request, proof role and algorithm. The PDF and manifest have separate roles even if both use `9C`. A failed or expired half leaves the operation pending or rejected. No implicit classical-only retry. A legacy PDF viewer may validate the embedded signature alone. Only a policy-aware verifier can enforce the two-proof requirement.

### PIV and middleware status

The current [SP 800-78-5](https://csrc.nist.gov/pubs/sp/800/78/5/final) and [SP 800-73-5](#28-piv-over-nfc-and-the-virtual-contact-interface) profile uses classical signature keys. [NIST's publication list](https://csrc.nist.gov/Projects/piv/publications) dates the revision 6 drafts to 12 June 2026. Treat the working texts below as changeable evaluation targets. Freeze a dated copy and compare revisions before every procurement decision.

- [Draft Part 1 Tables 5–8](https://pages.nist.gov/piv-standards/sp800-73pt1/) assigns `96` to PQ PIV authentication, `97` to the digital signature, `98` to key management and `99` to card authentication. The PQ signature certificate is `5FC125` with 9,216 bytes minimum capacity. For `97` require fresh PIN Always or OCC Always and VCI on RF. Test `9C` and `97` independently.
- [Draft Part 2 §3 and Appendix A.4.3](https://pages.nist.gov/piv-standards/sp800-73pt2/) uses algorithm `18` for ML-DSA-65 and `19` for ML-DSA-87. It proposes hedged pure signing with an external 64-byte message representative μ. Derive it inside an approved provider from the public key, context and exact signed input. This interface differs from HashML-DSA and from passing a file digest. Do not expose it to a web caller.
- [Draft SP 800-78-6](https://pages.nist.gov/piv-standards/sp800-78/) addresses separate PKIs and transition. A qualified PQ signing key alone says nothing about the algorithms protecting the CA chain, timestamps, revocation, card administration, device attestation, VCI, boot, recovery or software updates. Inventory and migrate each dependency on its own schedule.

Illustrative **logical** draft framing for `97`, before required RF protection, derived from Appendix A.4.3. Status words are outside the lengths. The example in that appendix for short ML-DSA-65 responses uses `96`. A supplier must demonstrate the signing key separately.

```text
GENERAL AUTHENTICATE   INS 87   P1 18   P2 97
Data                   7C 44 82 00 81 40 <64-byte external μ>
Response               7C 82 0C F1 82 82 0C ED <3309-byte signature>
Total response data    3317 bytes
```

At 256 response bytes per exchange, this would take the initial response plus 12 GET RESPONSE exchanges, ending with 245 bytes. Respect actual `61xx` status, transport limits, secure messaging and profile-specific sequencing. An extended response is usable only when supported end to end. Bound assembled data by the negotiated parameter set and reject any missing, extra or reordered fragment.

[Oracle's Java Card 3.2 APIs](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacardx/security/pqc/package-summary.html) are **preview features**. The [26.1 simulator](https://blogs.oracle.com/java/post-quantum-cryptography-on-java-card-apis-designed-for-secure-elements) can exercise key generation and [Signature variants](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacard/security/Signature.html) for pure, external μ and seed expansion. The API includes key export interfaces. Require provider and applet enforcement of non-exportability plus evidence of the installed API, supported mechanisms and available resources on the ordered image.

For desktop integration require [PKCS#11 3.2 §6.67](https://docs.oasis-open.org/pkcs11/pkcs11-spec/v3.2/os/pkcs11-spec-v3.2-os.html) mechanisms `CKM_ML_DSA_KEY_PAIR_GEN` and `CKM_ML_DSA` or a documented equivalent. A Windows KSP, CryptoTokenKit identity, PIV middleware or PDF verifier must demonstrate its own support. Use an independent implementation such as [OpenSSL 3.5 ML-DSA](https://docs.openssl.org/3.5/man7/EVP_SIGNATURE-ML-DSA/) for signature verification and a separately qualified CMS/path validator. Never substitute software key generation to satisfy an unsupported device request.

### Hardware evidence and shortlist

Public availability and retail observations below are dated 26 December 2026 UTC. Except for the named retail token, request written quotations for evaluation access, cards, applet and middleware licenses, personalization, certification and ongoing support.

| Platform | Evidence and availability | Decision |
| --- | --- | --- |
| NXP P71D600 with ZTPass | [GSA detailed experiment](https://www.idmanagement.gov/experiments/gsa-pqc-experiment/) reports beta firmware, Dilithium 2/3/5 document signing and verification in Unifyia, with authentication untested. Its 2 to 4 minute timings cover issuance. [Phase 2](https://www.idmanagement.gov/pqc/) concerns PKI migration. | Research evidence only. Require final ML-DSA vectors, key origin, RF path and production firmware. Do not infer support on J3R452, EV3C, [JCOP 4.5](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION) or [JCOP ID 2](https://www.nxp.com/products/JCOP-ID-2). |
| Infineon TEGRION [SLC27GDA584Q1](https://www.infineon.com/part/SLC27GDA584Q1) | Controller with 584 KB user NVM, 32 KB RAM, PQ coprocessor, ML-DSA and ML-KEM, ISO 7816 and ISO 14443 A/B. [SLC27 sample and volume announcement](https://www.infineon.com/technology-news/2025/INFCSS202510-004). | Strong silicon candidate. Obtain free resources after the OS and applets. A controller or its crypto library cannot establish finished-card compliance. |
| [jNet Javelin OS-PQC evaluation kit](https://www.jnet-secure.com/evaluation-kit) | Qualified partners can request three SLC27 cards, Eclipse activation card, Windows and PKCS#11 enablement, Android and iOS NFC/CCID support. [OS](https://www.jnet-secure.com/pqc-platform) advertises all three ML-DSA sets, with FIPS 140-3 lab work planned from Q1 2027. | **First development request.** Confirm exact SLC27 part, [Java Card and GP build](https://www.jnet-secure.com/javelin-os), commercial CAP rights and the delivered [PIV/FIDO versions](https://www.jnet-secure.com/applets). Treat VCI and draft `97` availability as unproven. |
| Thales Quantum IAS v1.0.0.A with MOC Server v3.1.1 on MultiApp V5.2 Premium PQC | [ANSSI-CC-2026/03](https://messervices.cyber.gouv.fr/visas/ANSSI-CC-2026-03-rapport.pdf) and [security target §§1 and 6](https://www.commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/ANSSI-CC-2026-03-cible.pdf) describe contact and contactless operation, generation and import, and RSA or ECDSA plus ML-DSA-65. Standalone ML-DSA is outside the evaluated scope. | **Production comparison for a licensed hybrid signer.** Require generation-only policy, actual RF signing, authorization, encoding, independent verification and distribution terms. No PIV inference. |
| [Cryptnox lab cards](https://cryptnox.com/post-quantum-cryptography-smart-card/) | Demo on request. Reports NFC ML-DSA-44 key generation and hybrid 44/65 signing. Reports 87 verification. The six published Sepolia operations used contact. | RF feasibility reference. Its wallet key model cannot establish an independently generated, non-recoverable personal certificate key. No claim for the retail PIV card. |
| [FEITIAN ePass2003 K40](https://www.ftsafe.com/store/product/epass2003-pqc-support/) | USB-C token. Vendor storefront variant metadata showed USD 99 and out of stock. [Dataway EU](https://www.datawaysecurity.com/pki/152-feitian-epass2003-pqc.html) listed EUR 93 in stock. [FT-JCOS](https://ftsafe.us/pages/post-quantum-cryptography) support varies by card. | Optional desktop middleware comparator. Confirm exact parameter set, hardware generation, drivers and shipping. No NFC or combined-card assumption. |
| [Yubico PQC public beta](https://www.yubico.com/pqc-beta-program/) and [TOPPAN PQC CARD Dual](https://www.holdings.toppan.com/ja/news/2026/08/newsrelease260803_1.html) | Yubico describes ML-DSA passkeys and PIV credentials in a new beta. TOPPAN announced dual-interface Java Card development targeting FY2027. | Separate evaluations. No upgrade inference for an existing 5C NFC. Dual interface alone does not imply DESFire. |

### Capacity and performance gates

**Planning calculation.** A dedicated ML-DSA-65 credential with expanded key, separate public key, 9,216-byte certificate container and 512 bytes of local metadata needs 15,712 bytes before implementation overhead. Reserving space for two generations takes 31,424 bytes. This is a sizing scenario for a provider that supports staging. For single-slot PIV renew by replacement. If all seven additional draft PQ containers are provided, their minima alone total 50,079 bytes, including the signature container. Count keys, OS, applet, transactions and update reserve separately.

A buffered design with 3,317 bytes of signed response, two 256-byte transport buffers, 64-byte μ and 1,024 bytes of session state budgets 4,917 bytes of RAM **plus** VM, stack, secure messaging and cryptographic workspace. Streaming changes that allocation. Obtain measured peaks, power requirements, persistent scratch writes and endurance for the exact build. The vendor's available working RAM is implementation-specific.

| Profile | Signature TLV chunks at 240 / 1,024 B | Example DER chunks at 240 / 1,024 B | Lower bound at 106 / 424 kbit/s |
| --- | ---: | ---: | ---: |
| 44 | 11 / 3 | 17 / 4 | 484 / 121 ms |
| 65 | 14 / 4 | 24 / 6 | 666 / 167 ms |
| 87 | 20 / 5 | 32 / 8 | 914 / 228 ms |

Chunk estimates assume eight bytes around a signature and the stated usable payload **after** wrapping. They count logical reads, excluding selection, authentication and signing commands. The 44 row is a sizing comparison outside the draft PIV profile. Wire times use just certificate and raw signature bits, rounded to the nearest millisecond. RF framing, negotiation, waiting time extensions, power, provider computation and client validation add latency.

[Cryptnox's 15 December 2026 vendor timings](https://cryptnox.com/post-quantum-cryptography-smart-card/) report about 4 KB working memory for their implementation, 0.59 s for ML-DSA-44 key generation and 0.32 s to read a 2,420-byte signature. Across 200 hybrid signatures per type on a desktop NFC reader, the reported mean and median were 1.6 and 1.3 s for 44, and 2.3 and 1.8 s for 65. These are device-specific feasibility data. They do not include the proposed document, PIN, VCI and trust workflow.

**PassBook acceptance target.** For ML-DSA-65 require p95 ≤5 s and p99 ≤10 s from successful holder verification to verified result with a warm certificate, excluding user time. Measure cold certificate discovery, key generation, sustained power and contact fallback separately. Test USB PC/SC contact, then ACR1555U RF, iOS Core NFC and Android IsoDep under the [dedicated signer policy](#28-piv-over-nfc-and-the-virtual-contact-interface). Exercise short and extended response limits, weak coupling, different orientations, removal at every chunk, timeout, phone backgrounding and device restart. Reject partial output, reset uncertain channels and obtain fresh consent before repeating an uncertain signature.

### Release conditions

1. Pin hardware, firmware, applet hash, provider API, parameter set, authorization method and issuance profile. Require a current evaluation report covering the actual operation and lifecycle. Obtain separate evidence for issuer control and applet coexistence.
2. Require fresh on-device key generation with approved entropy, non-exportability, witnessed or attested public-key origin, per-signature verification and no shared wallet seed. Exercise renewal and loss under separate test trust anchors.
3. Verify final-standard fixtures and real card outputs with two implementations, including external μ interoperability, exact lengths, malformed encodings, wrong audience, stale certificates and a missing required signature. Preserve policy and algorithm versions with each receipt.
4. Permit offline signing only under the [same evidence and release rules](#27-personal-signing-and-service-authentication) for every required signer. A queued half is never success. A lost card triggers independent certificate revocation, request cancellation and new issuance. Retain public validation evidence for earlier artifacts.
5. Combine form factors only when one orderable configuration passes all of these tests plus ordinary scan privacy, DESFire routing, installation, failure isolation and post-update qualification. For broadly discoverable PIV objects the separate signer remains preferable even if integration becomes technically possible.

---

## 30. Application catalog and installation decisions

**Recommendation.** Put a new service on the card only when it needs a distinct interoperable application, an independently owned private key or exclusive state while disconnected. Start with membership, admission, controlled access and limited service rights. Add campus and library integration, equipment return, secure print release and attended pickup without installing more code. A licensed authenticator and the separately audited purse are the most useful optional additions.

This catalog evaluates proposed services. External standards, products and retail availability were checked on 26 December 2026 UTC. A cited product demonstrates a possible integration point. Each issuer must still authorize integration and disclose the exact supported profile.

### How to read the tables

- **Core** uses PassBook's shared credential presentation. **Server** puts the new function in the service with no new card logic. **Independent** adds an isolated first-party applet. **Optional** qualifies a licensed applet or separate token. **Partner** leaves issuance and, where relevant, execution with the operator. **Research** and **Reject** have no production allocation.
- **Build / run** is a relative estimate. Low means configuration on a deployed profile. Medium includes a new adapter, supervised issuance or local controller. High means a new trust boundary, hardware qualification, regulated operation, certification or ongoing settlement. Each column assumes an already supported base card. The last column identifies the additional commercial or operational dependency.
- **Mobile** means a foreground, authorized phone reader unless the row says wallet or client. **Local** requires a reachable designated venue authority. **Isolated** requires a verified policy, fresh revocation state, bounded validity, a trustworthy clock and durable journal. Never infer permission from an RF technology. Apply the service limit and the credential limit together.

#### Resource and ownership model

These are incremental planning reservations from the [Java Card map](#10-programmable-card-specification), assuming presentation is installed. Reuse an audience only for the same issuer, mode, purpose, reader authority and disclosure boundary. An additional online pass in that audience costs zero additional card bytes.

| Allocation in the tables | Incremental cost and isolation | Readers, mobile and procurement |
| --- | --- | --- |
| None | Zero persistent bytes. May use an existing scoped proof or a separate phone credential. | Existing software or external identity client. No new card license. |
| Audience | 2,048 bytes for one audience, including dedicated key and credentials. | PassBook ISO-DEP phone, desktop or embedded reader. Existing template, policy and issuance costs. |
| Right | Audience plus 640 bytes per offline grant. | As above, with local verifier keys. Basic and TrueTags cannot execute this protocol. |
| Counted | Right plus 2,048 bytes per mutating audience for receipts. | Qualified bidirectional reader and recovery service. Require exclusive authority, including against phones and replacements. |
| Purse | 32,768 bytes per qualified program. Separate CAP, domain, keys and liability. | Qualified terminals, online reservation service, program review and reconciliation. |
| Native | Dedicated DESFire application, keys and files. Price and capacity depend on the licensed profile. | Operator-compatible reader, controller and protected verifier, normally a SAM for isolated service. A phone needs an approved key service or secure module. |
| Licensed | Separate token or measured partner package, Security Domain, key objects, certificate or resident-record quotas and upgrade margin. | Contract for applet, middleware, issuance tools, certification scope, support and removal. No assumed bytes in the base image. |

For example, library access, meal credit and print release on one campus use three audiences. If library and print are online and one meal right can be consumed while isolated, incremental Java storage is `3 × 2,048 + 640 + 2,048 = 8,832` bytes. A second online meal plan can share resolution within the meal audience. A separate money program costs another purse reservation. Do not allocate the same meal or money on both Java and DESFire.

### Authentication, privacy and personal authority

| Candidate and decision | Deployment and offline behavior | Security and privacy | Build / run and dependency |
| --- | --- | --- | --- |
| Hardware authentication, FIDO2 and device-bound passkeys — **Optional** | Licensed authenticator. OS security-key UI on compatible NFC phones or supported desktop transport. Online for PassBook. | Require user verification, separate PIN and reset, per-relying-party credentials, restricted credential enumeration and independent recovery. | Medium / medium with a certified product. Require certified release, transport and credential capacity. |
| WebAuthn and synced passkeys — **Server** | None. Existing IdP and platform authenticator on desktop and phone. Remote login requires connectivity. | Verify origin, challenge, RP ID, presence and verification. A synced key must not be recorded as proof of a specific physical carrier. | Low / medium if supported by the IdP. Validate its assurance signal. |
| Account recovery — **Server** | None. Enroll a second distinct authenticator or independent recovery path. Online or attended restoration. | Loss of one card must not remove every factor. Notify independently, re-proof sensitive changes, revoke lost bindings. | Medium / high. Staff review and redress are recurring costs. |
| OATH HOTP and TOTP — **Reject** for the shared card | Would need a protected seed per account plus HOTP counter or trusted time source and a phone or desktop client. Codes can be generated offline. | Shared secrets, disclosure in ordinary UI, phishing exposure and synchronization support. No origin-bound approval. | Medium / high. For mandatory legacy services use their supported separate token. |
| Personal identity, one verified attribute, age threshold — **Core** | Right per approved claim, or Audience with online answer. Authorized mobile or fixed verifier. Isolated only for pre-consented predicates. | Proof issuer, audience and validity must match. Return the threshold fact. Keep birth date, photos and full records off the card. | Medium / high. Proofing, corrections and verifier contracts. |
| Selective disclosure, verifiable credentials and mobile identity companion — **Server** | None. Trusted phone wallet handles presentation. Offline only under the external verifier's accepted local profile. | User previews the fields. Bind the proof to verifier and transaction. Do not copy a government identity or present reused assertions as unlinkable. | High / high. Relying-party acceptance, wallet integration and trust lists. |
| Personal certificate, document signature and exceptional approval — **Optional** | Licensed private PIV signer. Contact workstation or qualified VCI phone. Local creation with deferred status checks where permitted. | Fresh approval and PIN per use. Public PIV objects can correlate visits. Issue separately. | High / high. CA, middleware, timestamping and validation evidence. |
| Post-quantum signer — **Research** | Separate evaluation card. Dedicated client and verifier. Offline evidence rules apply to both required proofs. | No downgrade to a partial result. Independent key generation and revocation. | High / high. See [memory, transport and actual products](#29-hardware-backed-post-quantum-signing). |

[WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) defines the relying-party interface. [CTAP 2.2 Proposed Standard](https://fidoalliance.org/specs/fido-v2.2-ps-20250714/fido-client-to-authenticator-protocol-v2.2-ps-20250714.html) covers NFC and authenticator operations. For a physical passkey evaluate a [commercial card](https://cryptnox.com/how-to-use-cryptnox-fido2-smartcard/) against [FIDO certification](https://fidoalliance.org/fido-user-authentication-certification-programs/), discoverable credential management, removal, full memory and NFC user presence on every target OS. Optional `remainingDiscoverableCredentials` estimates free slots. Contract for a tested minimum. Generic PC/SC support alone cannot guarantee browser security-key discovery.

For comparison [HOTP](https://www.rfc-editor.org/rfc/rfc4226.html) and [TOTP](https://www.rfc-editor.org/rfc/rfc6238.html) are deployed on [separate commercial authenticators](https://docs.yubico.com/hardware/yubikey/yk-tech-manual/yk5-apps-oath.html). Keep recovery under [SP 800-63B-4 §4](https://pages.nist.gov/800-63-4/sp800-63b.html). [Identity](#05-identity-disclosure-and-recovery) defines the SD-JWT, OpenID4VP and mdoc boundaries. [Signing](#27-personal-signing-and-service-authentication) defines certificate trust and explicit approval.

### Institutions, attendance and custody

| Candidate and decision | Deployment and offline behavior | Security and privacy | Build / run and dependency |
| --- | --- | --- | --- |
| Membership, season pass, convention badge and restricted sessions — **Core** | Audience or Right for repeat admission. Counted per independently consumable benefit. Mobile gates, local venue authority or isolated bounded rights. | Separate staff and visitor purposes. Share attendee contact details only after a distinct consent action. | Low / medium. Event operator owns eligibility and refunds. |
| Employee or student status — **Core** | Audience or Right. Staffed mobile desk, campus portal or fixed controller. Time-limited affiliation can be checked in isolation. | End-date from HR or registrar. Separate enrollment, door, exam and purchase authority. No grade or employment history on card. | Medium / medium. Authoritative roster feed and termination SLA. |
| Campus card — **Server** | None for the grouping itself. Compose separate library, transport, meal and access programs. Each preserves its own offline limit. | One card replacement must fan out to issuers without joining borrowing and travel history. | Medium / high. Campus contracts, disputes and staggered issuer cutovers. |
| Library patron — **Server** | Audience. Staff phone or circulation terminal to library system. Local loans only against authoritative item state. Isolated returns get pending receipts. | Keep titles, fines and borrowing history inside library. Use a local patron alias. | Medium / medium. Circulation-system connector and library approval. |
| Healthcare identifier — **Partner** | Audience if approved. Authenticated intake station, online resolution only. A phone can present a patient-approved reference. | Provider confirms identity independently before record access. No diagnosis, visit roster or universal medical number. Never gate emergency care. | High / high. Provider integration, legal basis, consent, access audits and contractual controls. |
| Equipment lending and rentals — **Core** | Audience plus item inventory. Counter, mobile staff or dock controller. Counted for isolated rental credits only. A unique item needs a single custody writer. | Bind item, renter, due time and condition to separate checkout and return receipts. No automatic damage charge. | Medium / medium. Inventory integration and return disputes. |
| Locker or parcel pickup — **Core** | Right or Native with lock controller. A local controller may own the single compartment while isolated. Mobile issuance and staffed assistance. | Short lease, scoped to compartment and action. Erase customer association before reassignment. Record opening separately from authorization. | Medium / medium. Sensor feedback, service override and abandoned-property process. |
| Hotel guest key — **Partner** | Native or Licensed under hotel control. Approved encoder, hotel lock or mobile key. Local room validity depends on lock clock and update route. | Re-key after reassignment. No release of stay history or public room number. | High / high. Property-management system, lock licensing and operator support. |
| Office, gym, restricted room or contractor entry — **Core** | Right or Native. Controller enforces schedule, zone and expiry. Phone enrollment where supported. Isolated only within delegated policy. | Separate reader proof, authorization and actuation. Local safety and emergency controls remain independent. | Medium / high. Commission reader, controller and protected wiring. |
| Aliro — **Partner** | Licensed physical card or approved mobile wallet with certified readers. Require vendor evidence for disconnected validity and updates. | Delegate only designated sites. No legacy UID fallback. Assess any other enabled applications for correlation. | High / high. Certified combinations, issuer integration and requalification. |

The [University of Washington Husky Card](https://hfs.washington.edu/about-hfs/services-operations/husky-card-services/) illustrates the multi-service model. [NISO NCIP](https://www.niso.org/standards-committees/ncip/ncip-core-message-set) supplies circulation messages. [FHIR Patient.identifier](https://www.hl7.org/fhir/R5/patient-definitions.html) is a possible provider-side mapping. Assess [student-record identifiability](https://studentprivacy.ed.gov/content/personally-identifiable-information-education-records) and [HIPAA minimum necessary rules and exceptions](https://www.hhs.gov/hipaa/for-professionals/privacy/guidance/minimum-necessary-requirement/index.html) for covered deployments.

[Vingcard's Encoder 4010](https://www.vingcard.com/en/solutions/equipment-accessories/accessories) supports Visionline and Vostio, including DESFire encoding. That does not grant PassBook the keys, file formats or permission to issue a room key. [OSDP](https://www.securityindustry.org/industry-standards/open-supervised-device-protocol/) addresses reader-to-controller communication. Use Secure Channel where integrated.

**Physical Aliro is a real procurement option.** The CSA lists [Safetrust One Card](https://csa-iot.org/csa_product/safetrust-one-card/) hardware 1.0, firmware 1.0.23, certificate `CSA26027ALR80039-NF`, and [Neural Sensor Keypad](https://csa-iot.org/csa_product/neural-sensor-keypad/) family SA520/SA530, firmware 1.57.1857, certificate `CSA26023ALR80035-NF` for Aliro 1.0. Confirm the actual interoperability and local key lifecycle. [Vendor claims of DESFire compatibility](https://www.safetrust.com/press-releases/safetrust-one-is-now-aliro-certified-and-nfc-forum-certified/) do not establish licensed EV3 functionality, rights to install PassBook CAPs or privileges over a building's existing credentials.

### Mobility, loyalty and money

| Candidate and decision | Deployment and offline behavior | Security and privacy | Build / run and dependency |
| --- | --- | --- | --- |
| Private shuttle, timed ride or concession — **Core** | Right or Counted. Mobile inspector and embedded validator. Isolated within the grant or a single ride allocation. | Prove fare class only. Separate inspection from debit. | Medium / medium. Operator rules, missing taps and customer support. |
| Public transit interoperability — **Partner** | Native or Licensed, operator-approved validators, SAMs and inspector devices. Operator decides offline and mobile acceptance. | Separate keys, fare domain and deny list. Minimize trip retention. | High / high. Fare certification, clearing and issuer agreements. |
| Parking permit and session — **Core** | Right for permit. Local barrier controller owns entry and exit. A phone may inspect. Isolated sites need a bounded allocation. | Pair entry and exit, avoid routine plate exposure and charging on permit check. | Medium / medium. Operator inventory, tariffs and lost-exit handling. |
| EV charging — **Partner** | Audience or Native at approved charger. Mobile consent before price commitment. Isolated only under operator-approved capped exposure with a local meter. | Bind connector, maximum cost, tariff and session. Stop authority stays with operator. No universal charging ID. | High / high. Charging network, meter, billing and connector compatibility. |
| Loyalty, punch card, non-cash points and meal count — **Core** | Audience for account resolution. Counted for an exclusive debit-only allotment. Mobile or POS. No isolated arbitrary awards or resets. | Separate units, expiry and reversal policy. No cash conversion through scan actions. | Low / medium online, high for isolated state. Merchant program support. |
| Gift card, shared balance and monetary meal account — **Server** | Audience plus ledger. POS or mobile checkout. Local venue spending only against reserved funds. | Limit merchant, currency, source and transfer rights. Preserve outstanding claims on loss. | High / high. Custodian, reconciliation, refunds and specialist review. |
| Disconnected monetary spending — **Independent** | Purse with one reserved allocation. Qualified secure terminal. No general phone debit until the entire trusted path passes review. | Atomic debit and recoverable receipt. No mirrored balance in another environment. | High / high. Financial program controls, loss limits and independent evaluation. License if mandated. |
| Linked payment method — **Server** | None beyond an authorized purchase credential. Trusted client or approved till. No offline bank approval. | Merchant-bound consent and explicit amount. Retain processor references off the card. | High / high. PSP account, disputes and collection authority. |
| Open-loop payment — **Partner** | Licensed issuer product on certified hardware and terminals. Issuer defines wallet and offline features. | Scheme and issuer consent, separate keys, limits and liability. | High / high. Sponsor, approved personalization, network and product qualification. |

[Calypso certification](https://calypsonet.org/calypso-certification/) and [CIPURSE specifications](https://osptalliance.org/cipurse-specifications/) are examples of operator ecosystems. The [APDS parking model pp. 13–15](https://allianceforparkingdatastandards.org/wp-content/uploads/2026/03/APDS-Overview-v4.1-final.pdf) can inform an adapter. [OCPP 2.0.1 profiles](https://openchargealliance.org/certificationocpp/certification-ocpp-2-0-1/) address the charging station and management system. ISO 15118 Plug & Charge is an optional vehicle path. Require separate evidence for the NFC reader, local authorization cache, contract and hard cost limit.

### Other applications worth distinguishing

| Candidate and decision | Deployment and offline behavior | Security and privacy | Build / run and dependency |
| --- | --- | --- | --- |
| Secure print release — **Server** | Audience. Reader near printer and local authenticated spooler. Phone previews job. No release if ownership or queue is unavailable. | Bind individual job and printer, clear the display and expire unreleased jobs. Card never sees content. | Medium / low. Require support for [IPP Release-Job](https://www.rfc-editor.org/rfc/rfc8011.html#section-4.3.6) or an equivalent spooler operation. |
| Training clearance for a tool or lab — **Core** | Right for equipment class and expiry. Staff phone or local controller may check an isolated grant. | Present eligibility only. The supervising operator and independent safety interlocks still control operation. | Medium / high. Training provider, safety and site sign-off. |
| Shared bicycle checkout — **Partner** | Audience, phone and dock operator. Require a local rental writer and confirmed latch. No independent offline starts against a shared account. | Confirm return by dock evidence and give a receipt. Protect location history. | Medium / high. Operator API and recovery. [GBFS](https://gbfs.org/documentation/faq/) is public mobility data, insufficient to unlock a vehicle. |
| Device enrollment — **Server** | None. Approve intended device, tenant and scopes on a trusted phone. Online only. | Match a one-use enrollment challenge to the actual device and user. A staff badge alone cannot authorize enrollment. | Medium / medium. Existing scanner pairing or a separately reviewed [OAuth device flow](https://www.rfc-editor.org/rfc/rfc8628.html) where appropriate. |
| Hardware authenticity and supply-chain handoff — **Partner** | None on the person's card. Manufacturer device evidence or separately provisioned item tag, mobile intake station. Isolated observations remain pending. | A valid tag cannot prove the surrounding goods are intact. Separate device claims from staff identity and item custody. | High / high. Supplier roots and tamper evidence. Use [RATS](https://www.rfc-editor.org/rfc/rfc9334.html) and [EAT](https://www.rfc-editor.org/rfc/rfc9711.html) for device attestation and [GS1 EPCIS](https://ref.gs1.org/standards/epcis/) for custody events. |
| Secure device provisioning — **Partner** | None. Managed issuer station, device-held bootstrap identity and HSM-backed service. Phone may relay an authorized session. No ad hoc isolated provisioning. | Device generates keys. Bind proof to model, owner and policy. Keep administrative credentials out of presentation. | High / high. Manufacturer onboarding and supported [BRSKI](https://www.rfc-editor.org/rfc/rfc8995.html) or [EST](https://www.rfc-editor.org/rfc/rfc7030.html) profiles. |
| Arbitrary partner applications — **Partner** | Licensed or Native. Only contracted, tested interfaces and offline rules. No automatic mobile routing. | Separate privileges, quota and keys. Reject public identifiers that defeat the privacy policy. | High / high per release. Supplier evidence, removal, incident response and independent continuity obligations. |
| Medical history, password vault or universal recovery seed — **Reject** | Zero allocation. No public NDEF or shared applet. | Extreme disclosure and correlated loss for unrelated services. | High / high with no acceptable shared-card recovery model. |

### Integration gate

Reuse the existing pass, scanner and connector models for these decisions. On both inspected revisions, `src/worker/modules/scan/resolve.ts:candidateInScope` and `foundOf` are integration points for pass-backed eligibility, `scan/tag-choose.ts:chooseTagPass` handles candidate choice and `scan/act-value.ts:commitValue` applies existing nonfinancial actions. Keep financial postings and partner decisions out of `src/shared/contracts/scan.ts:ScanActionKindSchema`. Use a separately scoped partner contract for circulation, custody or machine commands. A connector that synchronizes a roster cannot authorize an unlocked door.

For authentication preserve `src/worker/modules/auth/oidc-handlers.ts:startOidc` and `callbackOidc`, with explicit assurance and freshness checks. Keep WebAuthn login and personal document signing outside `src/shared/contracts/reader-bridge.ts:ReaderIntent`. Preserve existing staff-badge scanning. New card content must satisfy [package isolation](#09-java-card-packages-and-ownership), exact free-space measurements and the [reader policy](#14-one-scan-across-five-credential-profiles). If the service cannot identify its authority, revoke independently and recover a lost response, keep it off the card.

---

## 31. Security, consent and privacy controls

**Decision.** Evaluate the proof, the person, the reader, the authorized action and the state of the right separately. A cryptographically authentic carrier can be stolen. A valid employee login confers no authority to sign for a customer. Require an explicit choice of loss policy, reader class and evidence floor for each transaction.

### Boundaries and assurance

`src/shared/contracts/assurance.ts:levelOf` currently rates a Basic badge low and a secure NFC badge medium on its own. Staff PIN behavior depends on the badge setting. Personal PIN and verified Polaris sign-in can raise staff assurance. `src/worker/modules/scan/badge-level.ts:{minimumFor,checkLevel}`, `staff-step-up.ts:stepUp` and `override-grant.ts:confirmOverride` apply specific controls. Preserve this ladder for **staff**. Neither a new card type nor a UI declaration can mint a staff level. It has no automatic mapping to a NIST assurance level.

The proposed verifier returns individual facts. Keep `identifierMatched`, `staticRecordVerified`, `dynamicMacVerified`, `counterScope`, `challengeVerified`, `readerAuthenticated`, `holderVerified`, `intentBound`, `consentVerified`, `grantVersion`, `revocationAgeMs` and `effectCommitted` separate. Include the verifier identity, scope and data source. Unknown is insufficient for a required fact. Verify service authorization only after establishing evidence and current authority.

| Operation | Minimum evidence for the proposed product | Additional authorization |
| --- | --- | --- |
| Low-risk list lookup, welcome or loyalty identification | Identifier matched, explicitly accepted by site | No sensitive details or value effects. Staff may require an independent visual check. |
| Ordinary public season admission | Site-approved Basic for low loss, otherwise verified SUN with scoped freshness or stronger | Active scoped right, allowed channel and visit rule. Record legacy risk acceptance. |
| Finite ticket or rental | Verified SUN or challenge proof. Attended low-risk exception can use listed code or Basic with independent ticket or holder check. | Designated gate, inventory, capacity, operator authority and quantity. High-value or isolated use requires challenge and exclusive writer. |
| Staff entrance, hotel or locker | Mutual DESFire authentication at a trusted controller or Java challenge | Commissioned door, current role and schedule, local policy and alarm state. Step up with a separate person factor for sensitive areas. |
| Restricted room, administrative recovery or credential transfer | Strong card proof when available plus independently authenticated principal | Fresh phishing-resistant user authentication or supervised re-proofing, authorized officer and separation of duties where required. No UID-only recovery. |
| Identity disclosure | Issuer-authorized claim and fresh proof of its bound key | Relying party, exact claim, subject consent and purpose |
| Monetary debit | Attested or managed payment terminal, authorized Java purse proof and signed receipt, or current online or venue wallet authorization | Trusted customer confirmation or scoped express policy, explicit merchant, currency, amount, limits and one writer |
| Saved method | Live customer approval independent of any low-tier lookup, or qualified challenge and approved express flow | Active agreement, processor conditions, step-up and verified outcome per [payments](#25-paying-a-participating-merchant-by-reference) |
| Login | Independent purpose-bound authenticator or verified account session | Relying party checks origin and user verification. No general authentication from possession of a pass. |
| Personal signature | Qualified signing key and applicable PIN or verification policy | Trusted document preview and fresh explicit intent. Membership reader is ineligible. |
| Production key change, applet install or settlement adjustment | Authorized hardened station and operator authentication | Independent approvers, purpose-bounded service and recorded custody or accounting evidence |

An exception opens a new, identified supervisory transaction where allowed. A scanner override cannot waive a failed proof, disabled issuer, hard cap, payment consent, safety rule, revoked key or incompatible profile. A failed strong proof is a terminal result for that presentation. A legitimate holder can start a separate recovery route.

### Key ownership and custody

| Boundary | Material and isolation | Recovery policy |
| --- | --- | --- |
| Platform and issuer trust | Offline or tightly controlled policy and certificate roots. Separate intermediates for organization, mode, usage and epoch. Publish scoped trust bundles. | HSM-protected backup under quorum for issuer continuity, monitored restore tests, pin successors ahead of transition |
| Carrier management | Per-carrier GP ISD key sets under the bureau or carrier issuer. Independent SSDs and separate ENC, MAC and key protection roles. | [SCP03 Amendment D v1.2](https://globalplatform.org/specs-library/secure-channel-protocol-03-amendment-d-v1-2/), S16, command and response protection. Require tested key transition and custody transfer. |
| Organization application | Per-audience issuer grant, verifier-authority, update, checkpoint and revocation signing keys. Card-generated proof key per audience, independent for purse. | Replace lost card keys. No authority recovery by copying a holder key. Separate issuer-managed roots or contracted HSM tenancy. |
| Native applications | Independent PICC, application admin, discovery, authentication, debit, load and TMAC keys. Use NXP [AN10922](https://www.nxp.com/docs/en/application-note/AN10922.pdf) with an exact validated input profile. | Recover issuer roots in HSM only. Distribute only needed roles to enrolled SAMs. Require authenticated host binding and terminal revocation. |
| TrueTag | Existing keyset versions and derivation, owner-supplied key boundaries, secure programming and SUN counters | Preserve [current profile](#06-physical-credential-profiles). New custody adapters must pass existing vectors before transitioning. A new diversification profile needs explicit reprovisioning. |
| Personal signing and FIDO | Independent user-controlled non-exportable keys, applet-local authorization | Certificate revocation, new key and re-enrollment or a previously registered alternate authenticator |
| Installation | Reader signing and transport keys separate from scanner cookie and staff identity, journal protection and site signer separate | Revoke device and invalidate policy. Recover encrypted evidence by authorized export. Never copy an active writer key to a replacement. |
| Application data | Existing `src/worker/platform/crypto.ts` envelope encryption, per-item AES-GCM DEKs wrapped by a versioned KEK. Bind record ID, organization and kind with authenticated data. | Extend `modules/keys/` rewrap inventories, preserve decryption until complete and verify old version retirement. Worker data encryption is separate from issuer key custody. |
| Provider, ledger and audit | Independent account-specific API authorization, webhook verification, posting authority and audit signer | Rotate independently. Preserve public verification material and version mappings for unsettled evidence. |

Separate physical or approved logical HSM partitions by trust domain and test/live. An organization can own an external issuer through a mutually authenticated signing service with the same restricted commands. Use a public-key registration ceremony with independent operator approval. Validate the exact HSM module, firmware, operating mode and service scope against [CMVP listings](https://csrc.nist.gov/Projects/cryptographic-module-validation-program/validated-modules) where required. A certificate for silicon is not inherited by a complete service.

**Constrain every private operation.** A Worker carries a short-lived service identity, resource reference and typed authorization to the custody service. That service independently verifies the intended object, role, generation, mode, payload schema, issuer limits and signed job. Allow named issuance, verification, receipt, derivation and management operations only. Never expose raw signing of caller-selected bytes, a generic key derivation service, unbounded APDU passthrough or arbitrary callback destinations. Neither the page, phone operator, POS software nor an export file receives an issuer master. A SAM is a delegated capability whose holder needs limits too.

Use a lifecycle inventory for algorithm, exact key version, owner, custody service, allowed operations, hardware evidence, activation, originator usage end, verification end, dependent cards, compromise and destruction receipts. Derive cryptoperiods from use, volume, product endurance and approved risk criteria. Follow [NIST SP 800-57 Part 1 Rev. 5](https://csrc.nist.gov/pubs/sp/800/57/pt1/r5/final) and track [its revision status](https://csrc.nist.gov/projects/key-management/key-management-guidelines). Publish trust before switching issuers. Stage card keys under an inactive slot, verify and advance epochs atomically, then deny issuance by predecessors. Keep only the old verification or escrow capability still required. An emergency compromise skips ordinary overlap for new approvals. Older readers that cannot enforce the floor stop.

### Device and service boundaries

- **Pairing.** Enroll an installation in a fresh authenticated scanner session. Bind a hardware-protected public key to scanner, site, reader transport, controller port, allowed firmware, test/live and revocation epoch. Obtain platform evidence where supported and approve managed alternatives explicitly. A USB or BLE accessory with no trusted identity remains a peripheral. The authenticated host is accountable. Check reported capabilities against a signed tested-device registry.
- **Network.** Authenticate issuer, processor, controller and site endpoints with pinned configuration, current TLS and mutual service identity where supported. Use one-use server challenges plus installation signatures for privileged client actions. Bind responses to method, request digest, intended endpoint, reader, session and expiry. Reject unknown origins, cross-mode cookies and user-supplied authority endpoints. Browser privileges stop at the [semantic reader interface](#14-one-scan-across-five-credential-profiles).
- **Tenant isolation.** Every access path proves issuer, organization, mode, current authority epoch and purpose. Grant only scoped party identifiers. Restrict the recovery join and signed inventory manifest to a small internal role, log every lookup and prohibit cross-tenant exports. An administrator of a partner cannot issue another tenant's right. Disable test keys at live verifiers.
- **Radio.** Authenticate the expected application and audience before revealing a subject. Bind challenge proofs to intent, reader and selected AID. Record replay at the verifier and command effect separately. Random RF IDs reduce correlation but do not erase timing, equipment, AID or repeated audience signals. Transmit no personal directory. A fast response alone cannot establish proximity. Require a qualified local proximity control or an additional user factor where distance matters.
- **People.** Use the current strict session and fresh proofing appropriate to the action. Apply [NIST authenticator lifecycle guidance](https://pages.nist.gov/800-63-4/sp800-63b/events/) for binding, notifications, alternative factors and recovery. Notify old channels, require independent verification on changed contact details and apply a review delay for elevated recovery. Never use a single help-desk lookup to transfer money, identities or personal keys.
- **Availability.** A lost connection is not authentication failure, but it cannot establish fresh approval. Enforce [bounded offline authority](#20-offline-authority-and-reconciliation), durable intent before write, retained evidence and replay of the same result. If the trusted clock, journal or issuer verifier is unavailable, deny the affected function. Preserve regulated emergency egress independently.

### Data handling

| Field group | Proposed collection and default lifecycle |
| --- | --- |
| Stray RF IDs, unknown badge data, raw APDU, PAN, PIN, private material | No diagnostic retention. Discard unrelated evidence locally. Production telemetry is reason, duration, capability class and coarse version. |
| Names, photo, date of birth | Private, consented verification purpose only. Prefer a derived assertion. No routine scanner roster copy. Remove raw proofing evidence when its documented purpose ends. |
| Device snapshot and queued evidence | Encrypt at rest. Expire roster at the earliest grant bound. Delete settled device evidence at checkpoint, keeping only the approved operational duplicate window and signed high-water mark. |
| Visits, observations and denials | Proposed default 30 days for identifiable low-risk operations, then aggregate or remove. Apply a shorter site policy, a regulated program schedule or a lawful hold where required. |
| Consent, revenue, settlement, revocation and CA history | Separate restricted evidence classes with explicit jurisdiction, expiry, access and hold review. No blanket retention period across products. Preserve minimal pseudonymous tombstones and keys needed to establish historic validity. |
| Audit and exports | Record actor, tenant, purpose, decision code, authority and policy revision, resource reference, before/after status and evidence digest. Redact proof bytes and identifiers in routine logs. Sign periodic audit checkpoints outside the application administrator's control. |

Enforce deletion across primary data, caches, R2, search projections, backups on restoration and partner processors. If a holder requests deletion while money or legal obligations remain, separate the required record, suppress operational use and disclose the retention basis. New tables must join existing retention, export, audit and key-rotation inventories before production. [Compliance](#26-regulatory-and-acceptance-decisions) identifies approval gates and jurisdictional exceptions.

### Incident decisions

| Incident | Immediate containment | Conditions for reopening |
| --- | --- | --- |
| Lost or compromised reader | Deny installation and SAM, stop new permits, distribute emergency revocation, retire per-device budgets and bound all still-offline exposure. | Audit last counters, account for gaps, rotate affected roles, pair replacement independently. Do not copy the old journal as active. |
| Lost card | Suspend all components, including independent partners, and stop express purchases. Expose revocation lag and reachable benefits to the owner. | Re-proof, reissue with new generations and settle prior rights separately. |
| Issuer or signing service compromise | Freeze issuance, withdraw affected trust entries, quarantine evidence after the earliest uncertain time and notify relying parties. | Independently authorize successor trust, inventory affected cards, re-prove and reissue. Review disputed actions individually. |
| Compromised shared discovery or site key | Disable affected issuer group and route, revoke local permits, identify devices and restrict data access. | Replace affected keys, demonstrate fresh enforcement and reassess tracking exposure. |
| Ledger imbalance, missing proof or diverging counters | Stop affected postings or settlement, ring-fence possible losses, preserve source records. | Independent reconciliation and dual-authorized compensating entries. No edits to historical transactions. |
| Privacy exposure | Stop the implicated collection or export, preserve limited incident evidence, determine parties, key access and timing. | Complete required notifications and remediation verification. Evaluate affected deployments before restoration. |

Assign incident command, privacy, issuer, payment and site responsibilities at onboarding. Rehearse containment, communications, recovery and post-incident verification following [NIST SP 800-61 Rev. 3](https://csrc.nist.gov/pubs/sp/800/61/r3/final). Keep notification deadlines tied to the affected program. A future algorithm transition installs a separately versioned suite and trust material. Enforce per-service minimums and explicit verifier support. Do not label a classical management or transport path post-quantum because an independent [signer](#29-hardware-backed-post-quantum-signing) supports ML-DSA.

---

## 32. Backend and repository integration

**Proposal against [fetched main](#03-what-the-platform-implements-today).** Preserve the Hono Worker, generated shared contracts, D1 authority grants, scan decision engine, desktop and mobile surfaces, jobs and provider abstractions. Add a custody service for keys, a local authority only where independent venue operation is required, and a separate posting authority only for a real-money program. These are design boundaries. No files listed below are changed by this specification.

### Service shape

Paths under `src/worker/modules/` are abbreviated by module. All proposed modules follow `routes.ts → service.ts → repo.ts`. Split by operation into `routes-*.ts`, named domain helpers and `repo-*.ts` near 300 lines. Worker SQL lives exclusively in repositories, including proposed repositories in a financial Worker. A domain service never imports Hono. Return typed rows and DTOs. Inject `ctx.clock.now()`, `ctx.ids.id()` and `ctx.ids.token()`. Classify database failures with `classifyD1Error`. Only platform error mapping emits HTTP. Use stable codes, redacted structured logs and explicitly classified failures.

```text
src/shared/contracts/
  carriers.ts  credentials.ts  credential-bridge.ts  credential-jobs.ts
  credential-readers.ts  credential-offline.ts  scan-credentials.ts
  identity-claims.ts  value-wallets.ts  payments.ts  certificates.ts
  access-control.ts  transit.ts
src/worker/modules/
  carriers/             inventory, assignments, component manifests
  credentials/          issuer, membership, bindings, rights, revocation
  credential-jobs/      controlled provisioning and issuer receipts
  credential-readers/   device enrollment, capability policy and grants
  credential-offline/   site allocation, bundles, receipt verification
  identity-claims/      person linking and consented assertions
  scan/                 existing resolver and action writer extended
  value-wallets/        financial program adapter and holder views
  payments/             merchant, consent and provider lifecycle
  certificates/         signing enrollment, consent and status
  access-control/       controller, lease and observation integration
  transit/              fare policy, journey, inspection and reconciliation
src/worker/workflows/
  credential-lot.ts  carrier-replacement.ts
workers/value-ledger/   optional private Worker for the financial authority
```

Names above are proposed. A new module owns a new responsibility. Do not move existing UID or SUN tag CRUD, tag provisioning, pairing, pass publication, scan gates, Apple issuer identity or provider-specific artifacts into this tree. Detailed record keys are in [database](#33-records-constraints-and-transaction-boundaries), wire names and privileges in [contracts](#34-api-bridge-and-event-contracts).

### Integration map

| Scope and existing source | Proposed change, owning operation and durable effect |
| --- | --- |
| `src/worker/index.ts`, `app.ts:createApp`, `app-routes-tenant.ts:tenantMounts`, `app-routes-platform.ts:platformMounts` and `app-routes-hooks.ts:hooksMounts` | Mount new routers by authority, use `platform/openapi.ts:{createRouter,register}`, preserve host, request, version, logging and body gates. Keep processor hooks outside authenticated user mounts with their own verification. |
| `platform/auth.ts:{requireCaller,requireStrictSession,requireHolderSession}`, `platform/api-scopes.ts:scopeCapability`, `src/shared/contracts/{common,api-keys}.ts` | Introduce explicit narrowly scoped permissions, step-up and role checks. Add role/plan entries and capability tests. Existing `wallet:*`, `nfc:*`, `scans:write` and admin status do not authorize financial action. |
| `modules/holders/service-operations.ts:{toHolder,changeHolder}`, `holders/service-attach.ts:attachWaitingPassesForEmail`, `me/routes.ts` | `identity-claims/link.ts:linkSubject` ties consenting private `people` to `credential_subjects`. Verified email attachment remains pass ownership only. Claim updates add consent and rotate affected assertions. |
| `apple/service.ts:registerDevice`, `wallet-providers/instance.ts:{getWalletInstance,getWalletInstanceById}` and `wallet-availability.ts:walletAvailability` | Preserve `devices`, `registrations` and `wallet_provider_instances` as channel records. Validate the associated pass, provider generation, release and retirement state before resolving its presented evidence. A registration or push token cannot prove a live device key. Give each separately provisioned app key an independent `credentials` row, scoped key origin and revocation path. Only physical credentials use `credential_components`. |
| `nfc/enrollments.ts:requestEnrollment`, `tag-jobs.ts:createTagJob`, `tag-job-start.ts:{startJobTag,startRekeyJob}`, `program-commit.ts:resultProgram` | Keep these for legacy jobs. `carriers/receive.ts:receiveLot`, `credential-jobs/advance.ts:advanceStep` and `carriers/assign.ts:claimCarrier` add `carrier_lots`, `carriers`, environments, job steps, proof references and assignment. Compare [enrollment](#19-enrollment-issuance-and-end-of-life). |
| `nfc/systems/registry.ts:recogniseTag`, `scan/tags-sun.ts:verifiedSunId`, `scan/tags-bind.ts:bindOnScanner` | Keep legacy static/dynamic recognition. Introduce `credentials/verify.ts:verifyPresentation` with typed adapters and `credentials/bind.ts:bindCredential`. Store issuer-specific `credentials` and `credential_bindings`. No selection by Java UID. |
| `passes/create-row.ts:createPassRowWithRelease`, `publish-flow-commit.ts:commitPublishArtifact`, `service-status.ts:setPassStatus`, `remove.ts`, `repo-credential-transfer.ts:startTransferBatch`, `repo-credential-transfer-finish.ts:finishTransferBatch` | `credentials/repo-rights.ts:rightStatements` maintains `service_rights` and increments affected selection revisions in the same grant. Source edition includes tenant, mode, membership, template policy and holder. An unresolved projection cannot authorize. Invalidate or fence delegated rights before destructive change. |
| `src/passkit/template/scan.ts`, `template/access/`, `behaviors/registry.ts`, `modules/templates/` | Extend template-owned action metadata with purpose, covered resource, automatic selection policy and assurance requirement. Validate in the manifest and release approval. Keep behavior generation. A release swap advances a policy watermark before affected rights are reused. |
| `modules/scan/pairing.ts:{createPairing,completePairing}`, `device-reader.ts:nfcReaderSettingsOf` and `guard.ts:requireScanActor` | `credential-readers/enroll.ts:attestInstallation` enrolls a key-bound reader on an existing device. `policy.ts:readerPolicy` intersects device, staff, session, site, firmware and route. Update `credential_readers`, policies, endorsements and device epoch. |
| `scan/routes.ts:scanRoutes`, `resolve-tag.ts:{resolveTag,actTag}`, `evaluate-tag.ts:planTagReads`, `tag-choose.ts:chooseTagPass`, `repo-tags-resolve.ts:tagPassIds` | Add `routes-credentials.ts:registerCredentialRoutes`, `credential-intent.ts:issueIntent` and `choose-right.ts:chooseRight`. Both legacy expansion and new credentials use complete ordered candidate paging with opaque continuation, then `resolve-evaluate.ts:evaluate`. Preserve user-binding and type restrictions. |
| `scan/act.ts:act`, `act-claim.ts:requestHashOf`, `act-claim-grant.ts:claimGrant`, `scan-write-grant.ts:scanWriteGrant` | Add internal `VerifiedPresentation` and `repo-credential-fence.ts:credentialFence` beside existing tag checks. Bind request hash, choice, credential, reader, generation, evidence and right. Commit `credential_transactions` and final receipt reference with the `scans` result. |
| `scan/act-check-in-grant.ts:openCheckInGrant`, `act-check-in-statements.ts:addCheckInStatements`, `repo-gates.ts:capacityFullPredicate`, `repo-event-attendance.ts:liveEventPresenceSql`, `group.ts:actGroup` | Extend gate predicates and witness model for disjoint capacity, exact seats and imported decisions. Add bounded `admit-selection.ts:admitSelection`. Existing bundle fan-out stays separate. `scan_gates` and `scan_presence` remain the cloud state. |
| `scan/act-value.ts:commitValue`, `effects-value.ts:valueEffect`, `act-value-statements.ts:addValueStatements` | Keep nonfinancial units and publish effects. Add source and allocation checks in publish and undo. Block template edits from minting delegated or ledger value. A financial action exits to the financial service before pass-value execution. |

#### Additional services

| Existing source | Proposed change |
| --- | --- |
| `src/shared/scan-offline.ts:offlineModeOf`, `scan/offline-policy.ts:requireOfflineList`, `routes-offline.ts:registerScanOfflineRoutes`, `batch.ts:syncBatch`, `repo-roster.ts:recordOfflineRead` | Keep legacy list, 50-item code sync and `scan_offline_reads`. Add `credential-offline/{bundle,allocate,import-receipts}.ts` for verified snapshots, `right_allocations`, ordered import and immutable evidence. Share actor, device-loss and reconciliation display logic. Do not replay a committed card debit as a new action. |
| `scan/access.ts:planAccessReads`, `session-zones.ts:sessionZoneChecks`, `occupancy/admission.ts:planOccupancy`, `routes-zones.ts` | `access-control/{service,policy,observations,leases}.ts` handles physical port mapping, policy delivery and observation intake. Retain existing zone and visit decisions. Record access decision and passage separately. [Controller records](#22-physical-access-control). |
| `scan/events-mutations.ts:assignScanners`, `scanning_sessions` and scanner device setup | `transit/{service,journeys,pricing,clearing}.ts` selects one applicable tariff, joins late taps and posts fare revisions through the ledger. Gate event attendance and travel are separate. [Transit records](#23-transit-and-fare-collection). |
| `modules/billing/{inbound,repo-credit-ledger}.ts`, `connectors/stripe/stripe-payments.ts` | Reuse inbox and outbox patterns only. `value-wallets/authorize.ts:authorizeSpend` signs an authorized request for `workers/value-ledger/`. `payments/{agreements,authorize,collect,refund,settle}.ts` owns seller flow. Add `src/worker/payments/providers/stripe/` with an explicit PSP port. Never load it through the inbound connector registry. |
| `platform/crypto.ts:{encryptSecret,decryptSecret,rewrapSecret}`, `modules/keys/rewrap-plan.ts`, `nfc/keyset-seal.ts` | Add `credentials/custody.ts` for narrowly typed remote signing, protected programming and verifier operations. Add reference and envelope inventories. Keep carrier, tenant and recovery authorities independent. |
| `modules/identities/resolver.ts:createIdentityResolver` and `modules/me/routes.ts` | Leave Apple issuer resolution unchanged. Add `certificates/{enroll,approve,verify,revocation}.ts`, private signing routes and [personal certificate records](#27-personal-signing-and-service-authentication). Never put a personal signing key in `signing_identities`. |
| `modules/audit/repo-granted.ts:grantedAudit`, `webhooks/kick.ts:kickAfterWrite`, `dispatch.ts:dispatchLane`, `deliver.ts:runLane`, `sign.ts:requestHeaders` | Attach sanitized audit and transactional outbox to durable actions. Extend `event_feed` and event contracts for explicitly subscribed, permitted tenant events. Do not deliver personal claims, raw proofs, keys, financial tokens or cross-tenant IDs. |
| `src/shared/privacy/data-classes.ts`, `modules/retention/{policy,receipts}.ts` and `org-lifecycle/{repo-plan,repo-export}.ts` | Classify new columns, implement export and deletion planning, retain legal holds, include jobs and provider dependencies. Block closure while unresolved custody, authority or settlement exists. |

#### Closed authority paths to extend

- **Rights invalidation.** Also hook `modules/channels/repo-write.ts:{writePassChannels,writeTemplatePolicy}`, `passes/repo-remove-compensate.ts:{claimRemovalTrusted,releaseRemoval,reinstateRemoval}`, `passes/repo-pass-trusted.ts:softDeletePass` and `holders/repo-offboard.ts:{offboardPasses,activeBindingsOn,offboardTagsGrant}`. Include already voided passes with a new credential binding in offboarding, even when `tag_bindings` is empty. Maintain the affected selection revision or an immediately blocking stale marker in every source grant, including changes to broad template or issuer policy. `scan/scan-pass-checks.ts:scanPassChecks` alone does not pin all content and release state. Enforce current coverage, channel, policy and source versions separately.
- **Principals.** The current `platform/authority-principal.ts` holder variant is pass-bound, and scanner authority is scanner ID and credential epoch. Add narrow verified account-owner, commissioned installation and historical receipt-intake principals, with ownership, scope, validity and epoch predicates in `authority-principal.ts`, `authority-granted.ts` and `authority-pin.ts`. A job cannot substitute for an HTTP actor. Use explicit `<scope>.job.<name>` purposes and limited table lists in `authority-job-grant.ts:{INACTIVE_OK_PURPOSES,CLOSED_OK_PURPOSES}` for mandatory receipt preservation, settlement or revocation after suspension or closure. No new service grant on a closed account.
- **Bounded writes.** Preserve `platform/authority-statements.ts` limits of 90 grant-read binds, 40 write binds and 32 KiB SQL. Preflight the maximum cardinality including selection and source checks. A shape that cannot fit one transaction cannot advertise all-or-none group admission. Do not omit fences to fit a budget.
- **Retries.** `platform/idempotency.ts` uses a 24-hour response lifetime and 15-minute in-progress interval. Keep business effects, durable step identifiers, generation floors and closure evidence beyond those windows. An expired request cache can never make an old receipt spendable again.

### Consistency and service placement

1. The route obtains `serviceContext(c)` and validates input and current scope. Resolve evidence into a worker-only type. Reads use the repository's read predicates. Writes use `platform/authority.ts:grant` or `jobGrant`, authorized tables and purpose. Extend `authority-tables.ts`, `authority-columns.ts`, `authority-part-tables.ts`, `authority-restricted/` and related guard catalogs. Classify immutable, trigger-epoch and volatile fields. A new selection epoch covers additions as well as removals. Test races including changes that return to the old value.
2. Recheck the actor, entitlement, assignment, reader, policy, non-revocation, selected pass generation, amount and state at commit. Prefer one grant with complete cardinality checks for a group decision. `authority-batch.ts:grantedBatch` allows a jointly committed sequence only with identical `codesKey`. Subsequent grants see earlier writes. Reject a plan whose checks depend on incompatible snapshots. [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) executes statements transactionally. A zero-row predicate is not a thrown SQL error. Ensure every dependent statement is gated by the winning claim and that required cardinality failure aborts the grant. Do not issue interactive SQL transaction commands through the D1 binding.
3. Commit intent, conditional business effect, receipt reference, audit and durable outbox together when on one store. Signing an immutable receipt can complete asynchronously from that recorded fact. A pending signature cannot be represented as an external proof. Do not put a remote service call inside a database transaction. A successful HTTP response from one store does not commit another.
4. **Money boundary.** The central Worker checks identity, live merchant and scanner authority in D1 and commits one single-use spending instruction with short validity, nonce and expected financial authorization version. A private financial Worker validates independently, rechecks wallet and merchant fences, expiry, order uniqueness, amount, active policy and balance, and posts or refuses. Its result is final for money. A timeout leaves an inquiry, never a new posting. A service-binding caller cannot authorize a free-form journal. Cross-domain revocation is pending until the remote fence is acknowledged. A high-risk revocation first blocks new instruction issuance and synchronously requests a freeze at the financial owner. Race outcomes follow the serialized freeze or spend there. Report propagation lag and retain in-flight exposures.
5. For card changes use staged images, authenticated read-back, exclusive allocation and reconciliation. For provider effects use the [durable collection protocol](#25-paying-a-participating-merchant-by-reference). For site commits import signed observations and the assigned writer's effect. All pending transitions have a status route, an expiry policy and a repair queue.

| Resource | Use and limit |
| --- | --- |
| Existing Worker and D1 `DB` | Live identity, credential lifecycle, scoped pass decisions and device control. Use primary authority for grants. [D1 read replicas](https://developers.cloudflare.com/d1/best-practices/read-replication/) can lag. Sessions and bookmarks preserve a client's progression, never global offline freshness. [Paid D1 limits](https://developers.cloudflare.com/d1/platform/limits/) include 10 GB per database and a single processing thread. Bound hot history and test write throughput. |
| Durable Object `SCAN_HUB` | Keep short-lived live coordination and display updates. [Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) suit coordination per key, but cannot atomically commit D1 or operate on an isolated LAN. Do not install a second event writer there. |
| R2 `BUCKET` | Immutable encrypted bundle shards, signed lot evidence and audit archives under separate prefixes with scoped access and lifecycle. Verify digest before exposure. [Object consistency](https://developers.cloudflare.com/r2/reference/consistency/) does not couple an upload to D1. Upload to a unique key first, attach under grant, collect unreferenced objects after a grace period. |
| `JOBS`, `WEBHOOK_JOBS` and `JOBS_DLQ` | Wake durable outbox operations with small identifiers. [At-least-once delivery](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) requires deduplication by effect, repair of missed enqueue and explicit ordering at the writer. |
| Workflows | Use for large lot commissioning and replacement fan-out with long waits. [Retried steps](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/) query idempotent operation status. No live RF session, secret or mutable financial state in a workflow step return. |
| Financial authority | Prefer an approved program operator ledger when contractual guarantees match. For PassBook-operated money use a dedicated private Worker with [versioned service RPC](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/), a managed PostgreSQL primary with fenced [synchronous failover](https://www.postgresql.org/docs/current/warm-standby.html) and [serializable transactions](https://www.postgresql.org/docs/current/transaction-iso.html). Justified by isolation, retained multi-account histories and published D1 limits. Costs include dedicated operations, backup and residency. Apply [Hyperdrive transaction pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/) with [query caching disabled](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/), transaction-local state and least privilege. Keep the DB unavailable to the main Worker. |
| Site and HSM services | An independent site authority is required for LAN-only global decisions. HSM and issuer operations require compatible custody and approved clients outside browser JavaScript. Lease and reconcile by bounded signed messages. No persistent dependency on a cloud service during an isolated decision. |

### Operations and ownership

Extend `src/worker/jobs/types.ts:JobSchema` through an area-owned schema fragment, `jobs/registry.ts:JOB_HANDLERS` and `jobs/cron.ts:CRON_HOOKS`. Handle work in the module's `jobs.ts` using the correct job authority and `platform/service-context.ts:createJobContext`. `createServiceContext` is the detached context alias and does not supply a principal. Use the existing queue and scheduler error paths. No secrets or arbitrary destinations in job messages.

| Proposed work | Claim and completion key | Repair |
| --- | --- | --- |
| `credential.bundle` | Site, policy and revision | Validate complete manifest, retry missing shards, expire old references |
| `credential.revoke` | Scope, generation and recipient | Poll signed acknowledgment. Escalate before the service freshness ceiling. |
| `credential.reconcile` | Stream, generation and contiguous range | Request missing evidence, resend checkpoints, quarantine conflicting digests |
| `credential.expire` | Grant or job and expected version | Mark due, hold uncertain allocations, never release them by timer |
| `payment.apply` and `payment.inquire` | Provider account, event or attempt | Re-fetch unknown status and reconcile journal before a new charge |
| `value.settle` | Book, merchant and close range | Reconcile cash outcome, freeze ambiguous batch and audit override |
| `certificate.refresh` and `transit.reprice` | Issuer status version or journey and revision | Fail closed on stale trust, post fare differences under unique revisions |

**Observability.** Emit metrics for stage latency by reader model and firmware, discovery category, incompatible routes, denial codes, durable pending age, batch backlog, grant expiry, unconfirmed passage, unresolved card commits, allocation totals, reconciliation gaps, daily trial balance, PSP mismatch, revocation receipt age and HSM error rate. Use bounded dimensions. No raw handles or order details in `EVENTS`. Link restricted audits by request and operation IDs. A nonzero trial balance, conflicting stream or key custody exception isolates the affected program immediately. A missed update or approaching storage limit blocks new grants before expiry. Integrate alert definitions, `src/shared/alert-codes.ts` and the operational alert inventory with the future implementation.

**Admin and holder.** Add credential tabs beside `src/web/admin/scanning/scanning-page.tsx:ScanningPage`, reuse `reader-options.ts:nfcReaderOption` and current tag, staff and event controls. Show commissioned inventory, lease holder, qualified routes, credential lifecycle, revocation reach and review queues by scope. Give financial operators a distinct merchant/settlement surface with limited refund, reconciliation and dual-authorization actions. Add cards, disclosure, express limits, transaction history, warning on stale allocations, lost report and certificate status under `src/web/portal/account-page.tsx:AccountPage`. Use `portal/holder-operations.tsx` for pass transfer consequences. No cross-organization lookup through a till. Use the existing UI kit, status copy, translations, route registration and feature gates.

**Clients.** Extend `src/web/scan/api/scan-api.ts` with a sibling to `scan-api-tags.ts`. Negotiate the [reader bridge](#14-one-scan-across-five-credential-profiles) and keep `input/claim.ts` and the reducer as the sole input owners. Link the [iOS](#15-ios-reader-integration), [Android](#16-android-reader-integration), [desktop](#17-desktop-pcsc-and-the-acr1555u) and [embedded](#18-dedicated-readers-and-controllers) adapters to the same typed intents. Preserve `sdk/python/src/passbook/station/{_card,_loop,_relay,_safe}.py` for controlled legacy provisioning. Extend that package with separate qualified, typed station profiles. No general RF service in the public SDK.

**Contract coordination.** Change shared contracts, feature entitlements and role capabilities in a coordinated contract PR before producers. Regenerate OpenAPI and inventories, generated operation kinds and SDKs with `tools/gen-sdk-{ts,py,go}.ts` and `src/shared/sdk-names.ts`. Preserve existing client pagination and retry semantics. Update `sdk/{typescript,python,go,cli}`, webhook examples, `docs/developers/` and branch-owned dated API changelog. A device-only or private custody route is never emitted as a broadly key-callable operation. Preserve old RPCs for at least one compatible deployment across auxiliary and main Workers. See [migration](#39-implementation-and-migration-decisions) and [testing](#38-conformance-and-acceptance).

---

## 33. Records, constraints and transaction boundaries

**Design only.** Existing business tables and authority grants stay in D1. Add the following logical tables in separately owned future migrations. The detailed SQL excerpts are illustrative fragments, unsuitable for direct deployment. They omit coordinated trigger inventories, grants, retention and backfill. A financial subledger has a separate owner and does not use a foreign key across stores.

### Storage conventions

- Unless explicitly private, each new D1 table has `id TEXT PRIMARY KEY` (UUIDv7), `org_id TEXT NOT NULL REFERENCES orgs(id)`, `mode TEXT CHECK(mode IN ('test','live')) NOT NULL`, `created_at INTEGER NOT NULL` in Unix ms and a unique parent key `(org_id,mode,id)`. A reference named in the tables below denotes a foreign key. Carry that scope through every child and index the child-side columns. For an existing parent with no matching scoped key, add a compatible unique index or an explicit guarded parent check before writing. Never accept tenant or mode from the request body as authority.
- Prefix every unique business key and access index below by `(org_id,mode)` unless a private or global boundary is specified. A “live” uniqueness condition includes unresolved reservations and suspension where a replacement might otherwise overlap. Enforce with partial indexes and state predicates. Use integer amounts and counts, positive generations, half-open time ranges `[from,until)` and fixed enums. Use byte strings for machine digests and bounded encrypted references for sensitive material.
- A mutable security-sensitive record has a trigger-maintained epoch for the specific dependency, plus separate lifecycle and key generations. A version number chosen by an API client is never authority. Changes that return to an old value still advance the epoch. For historical and financial data use restricted deletion, explicit retention and immutable compensating events. Do not inherit cascade deletion from a pass or organization.
- Private tables carry `id`, mode, timestamps and their indicated keys. Enforce mode in their foreign keys to mode-bearing records. References to existing global users are single-column FKs to `users(id)`, which has no mode. Never transfer permissions across modes through that link. Put private joins behind a dedicated principal, table restrictions and projection DTOs. No tenant read can follow a key from one issuer to another. Use scoped aliases at service boundaries even when internal IDs exist.

### Private recovery, carrier and certificate tables

| Table | Required fields and links | Identity or invariant |
| --- | --- | --- |
| `people` | `status, recovery_policy, proofing_ref?, recovery_epoch` | Private per mode. No mandatory email or name. |
| `person_accounts` | `person_id → people, user_id → users, verified_at, ended_at?, evidence_ref` | One active person per user and mode, several accounts per person with independent evidence |
| `subject_links` | `person_id, org_id, subject_id → credential_subjects, consent_id, ended_at?` | One active recovery link for an issuer subject. Guardian authority uses a distinct delegation. |
| `identity_claims` | `person_id, issuer_ref, kind, encrypted_value_ref, proof_ref, assurance, verified_at, valid_until, status, version` | Unique person/issuer/kind/version. Index status and expiry. Preserve assertion provenance. |
| `disclosure_consents` | `person_id, issuer_ref, audience_ref, purpose, fields_digest, terms_digest, granted_at, expires_at, withdrawn_at?` | Immutable terms per revision, one effective revision per scope. Published claim references the correct revision. |
| `person_delegations` | `person_id, delegate_user_id, resource_ref, actions, valid_from, valid_until, revoked_at?` | Parent or guardian powers require explicit resource and allowed acts. |
| `carrier_lots` | `supplier_ref, order_ref, sku, mask, os_build, route_profile, manifest_digest, acceptance_state` | Unique supplier/order/lot digest. Approved configuration required. |
| `carriers` | `lot_id, inventory_ref, profile, custody_state, generation, suspended_at?, retired_at?` | Unique inventory reference per mode. Restricted fulfillment lookup. |
| `carrier_environments` | `carrier_id, slot, system, route_profile, manifest_ref, key_ref, generation, state, measured_free_bytes` | Unique carrier/slot and verified component enrollment reference. No dual credential by serial inference. |
| `carrier_assignments` | `carrier_id, person_id?, loan_ref?, starts_at, ends_at?, returned_at?, authority_generation` | One open custody episode per carrier. Require a person or accountable loan. Check temporal overlap and loan bounds. |
| `credential_components` | `environment_id, org_id, credential_id → credentials, assignment_id, generation, state` | One active component per physical credential. Prove same carrier and mode for environment and assignment. Per-environment fan-out index for loss. Digital delivery stays in provider records. A separately provisioned digital key has its own credential and key origin. |
| `personal_certificates` | `user_id, issuer, serial, role, generation, fingerprint, encrypted_chain_ref, valid_until, status` | Unique issuer/serial, indexed expiry. Require certificate-to-key possession evidence. |
| `signing_requests` and `signature_receipts` | Request user, optional tenant purpose, certificate, payload reference, format, digest, challenge, expiry and decision. Receipt references request, signature digest, status evidence and time. | Unique request nonce and one final result per request. No raw document in audit. See [signing](#27-personal-signing-and-service-authentication). |
| `signing_request_proofs` | Request ID, proof role, algorithm, certificate generation, immutable input digest, approval ID, signature reference, status evidence and verification time | Unique request/role/algorithm. Require one approval per private-key operation. A PDF revision and a detached manifest are distinct roles. Finalize only after the required set verifies. |

### Tenant credential records

| Table | Required fields and links | Unique key or lookup |
| --- | --- | --- |
| `credential_issuers` | `namespace, authority_ref, program_ref, policy_version, state` | Namespace and program. Explicit federation trust per named relying party. |
| `credential_key_refs` | `issuer_id, domain, purpose, algorithm, epoch, custody_ref, public_material_ref?, origin_evidence_ref?, not_before, retires_at, state` | Issuer/domain/purpose/epoch, restricted custody reference, no secret material. For a device key use a per-device domain and proof of origin. No portable device serial. |
| `credential_subjects` | `issuer_id, alias_digest, status, selection_revision` | Issuer/alias. Consent to a second organization yields a different alias. |
| `program_memberships` | `subject_id, issuer_id, product_ref, membership_ref, valid_from, valid_until, status` | Issuer/membership reference. Permit multiple memberships per subject, including the same product. |
| `credentials` | `issuer_id, audience_id, profile, handle_digest, key_ref?, generation, assurance_policy, state, valid_from, valid_until` | Unique issuer/audience/handle/generation. One active generation per handle, optionally retire aliases entirely. Independent key and generation for each dual component. |
| `credential_bindings` | Credential, one target, binding version, validity, creator, target selection revision and state | One open binding per credential in this profile. A subject can have several credentials. Pin pass ownership and holder generation when applicable. |
| `binding_passes` | `binding_id, pass_id → passes, credential_generation, owner_generation, status` | Binding/pass. If using a subset, an empty subset allows nothing. Explicit subscription mode is separate. |
| `service_rights` | `issuer_id, subject_id?, membership_id?, pass_id?, audience_id, purpose, action_id, resource_id, event_id?, product_class, priority, valid_from, valid_until, remaining?, revision, source_version, state` | Unique immutable issuer source and unit reference. Require a subject or pass, with beneficiary checks when both exist. Index by subject, audience, purpose, resource, action, priority, expiry, issued time and ID. Seat, owner and type changes advance source revision. |
| `credential_revocations` | `issuer_id, audience_id, series, ordinal, target_kind, target_digest, generation, effective_at, reason_code` | Unique issuer/audience/series/ordinal. Monotonic distribution and reproducible deltas. Restoration uses an explicit signed superseding state. |
| `credential_jobs` | `operation, target_ref, requester_id, operator_ref?, reader_id?, expected_epoch, lease_version, lease_until?, status, idem, request_hash` | Unique requester/idem and one open job per affected component. Bureau jobs use a restricted issuer scope. |
| `credential_job_steps` | `job_id, ordinal, operation_id, expected_revision?, observed_revision?, expected_digest, desired_digest, observed_digest?, state, receipt_ref?, attempt_count` | Unique job/ordinal and operation ID. Record authenticated completion before the next step. |

A protected private mapping to inventory is sufficient to derive a carrier-level stop. An issuer-facing `credential_bindings` row has no person or common carrier identifier. Do not join through `passes.owner_user_id` to unrelated products simply because the same user also controls a different organization.

#### D1 binding example

Each of the four referenced tables needs a matching scoped unique parent index. For a subject binding `selection` is either an expressly authorized subscription or an explicit subset. A service check also proves issuer and audience compatibility, ownership, time and exact credential generation under the grant. A foreign key alone cannot establish those facts.

```sql
CREATE TABLE credential_bindings (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('test','live')),
  credential_id TEXT NOT NULL,
  pass_id TEXT, subject_id TEXT, membership_id TEXT,
  selection TEXT NOT NULL CHECK (selection IN ('single','subset','subscription')),
  version INTEGER NOT NULL CHECK (version > 0),
  target_revision INTEGER NOT NULL CHECK (target_revision >= 0),
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  valid_from INTEGER NOT NULL, valid_until INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','active','suspended','ended')),
  CHECK (valid_until > valid_from),
  CHECK ((pass_id IS NOT NULL) + (subject_id IS NOT NULL)
         + (membership_id IS NOT NULL) = 1),
  CHECK ((subject_id IS NOT NULL) = (selection <> 'single')),
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, credential_id, version),
  FOREIGN KEY (org_id,mode,credential_id) REFERENCES credentials(org_id,mode,id),
  FOREIGN KEY (org_id,mode,pass_id) REFERENCES passes(org_id,mode,id),
  FOREIGN KEY (org_id,mode,subject_id)
    REFERENCES credential_subjects(org_id,mode,id),
  FOREIGN KEY (org_id,mode,membership_id)
    REFERENCES program_memberships(org_id,mode,id)
);
CREATE UNIQUE INDEX binding_open
  ON credential_bindings(org_id,mode,credential_id) WHERE state <> 'ended';
CREATE INDEX binding_pass ON credential_bindings(org_id,mode,pass_id,state);
CREATE INDEX binding_subject ON credential_bindings(org_id,mode,subject_id,state);
CREATE INDEX binding_member ON credential_bindings(org_id,mode,membership_id,state);
```

Stage a replacement in its job. Move the old binding to ended and insert the successor in one guarded commit after required offline closure. A time-expired binding still blocks reassignment until explicitly ended. Do not allow concurrent inserts simply because an expiry timestamp is in the past.

### Readers, allocation and evidence

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `credential_readers` | `origin_kind, installation_ref, public_key_ref, transport, firmware_profile, generation, status, endorsed_caps_digest` | Unique installation/generation. Require one commissioned origin. Deactivation blocks new permits. Keep history after removal of a scanner assignment. |
| `credential_reader_origins` | `reader_id, role, scanner_id?, controller_id?, site_id?, network_id?, bureau_ref?, started_at, ended_at?` | Exactly one anchor, one open association per reader. Scanner anchor references `scanners`. Require a matching current `scanning_devices(org_id,mode,scanner_id)` during the live grant. Controller, site, transit and bureau anchors require separate approved commissions. |
| `credential_reader_policies` | `reader_id, session_id?, audience_id, purpose, version, allow_digest, valid_from, valid_until, signer_ref, state` | Unique reader/session scope/audience/purpose/version, with a separate key for null session. Include policy and reader epochs in the grant. |
| `credential_sites` | `site_ref, authority_key_ref, generation, status, last_checkpoint` | One active writer key per site generation. No two primary writers for the same partition. |
| `credential_snapshots` | `site_or_reader_ref, scope_digest, revision, deny_series, deny_through, issuer_epoch, issued_at, expires_at, manifest_ref, digest` | Unique consumer/scope/revision and index expiry. Separate signed receipt of installation. |
| `right_allocations` | `right_id, writer_kind, writer_ref, partition_ref, generation, issued_units, spent_units, returned_units, valid_from, expires_at, state, close_ref?` | Unique right/partition/generation, unclosed partition unique. Debit allocable pool in same grant. Spent plus returned never exceeds issued. Monetary allocations use their own book. |
| `credential_streams` | `writer_kind, stream_ref, generation, accepted_through, last_digest, status` | Unique writer/stream/generation. One audience counter for service mutations, one allocation counter for purse, separate reader journal series. |
| `credential_transactions` | `reader_id, session_id?, actor_ref, idempotency_key, intent_digest, policy_version, purpose, selection_revision?, binding_id?, authority_ref, generation, result, scan_id? → scans, external_ref?` | Unique actor scope/idempotency key, immutable intent and effect references. Index pending by authority and time. One receipt can have many child effects. |
| `credential_transaction_steps` | `transaction_id, ordinal, kind, principal_ref, method, resource_ref, step_key, revision, request_digest, challenge_digest?, choice_digest?, authorization_ref?, expires_at?, status, result_ref?` | Unique transaction/ordinal and principal/method/resource/step key. One outstanding mutation authorization per transaction, never replaced while uncertain. Store immutable steps for challenge renewal, selection, receipt submission and recovery. |
| `credential_effects` | `transaction_id, ordinal, right_id?, pass_id?, scan_id?, quantity, effect_digest, state` | Unique transaction/ordinal, one child per independent service effect. Two tickets never share one gate. |
| `credential_receipts` | `transaction_id, role, stream_id?, sequence?, effect_digest, proof_ref, verifier_ref, recorded_at, disposition` | Unique semantic role per transaction and one authenticated committed record per stream/sequence. Store alternate evidence and conflicting claims separately. |
| `credential_imports` | `reader_id, reader_generation, seq, envelope_digest, sealed_ref, received_at, decision_at, disposition, receipt_id?` | Unique reader/generation/seq. Distinguish uploaded, verified, posted and acknowledged. Index gaps. |
| `credential_exceptions` | `transaction_id?, stream_id?, incoming_digest, evidence_ref, category, resolution_ref?, status` | Restricted, append original and all incoming conflicting evidence. Replayed conflicts are idempotent. |
| `credential_outbox` | `operation, aggregate_kind, aggregate_id, revision, ordinal, payload_ref, state, next_at, lease_until?, attempts` | Unique operation/aggregate/revision/ordinal. Ready index by state and next time. No RF or processor secret in queue messages. |

On main `0297_scan_device_kinds.sql` defines `scanning_devices.scanner_id` as its primary key. Add scoped unique parent indexes before introducing composite constraints. Keep closed origin history as immutable authority references. Remove or close active joins before deleting a parent. The holder phone is a temporary relay authenticated by a private, expiring claim lease on the job. It never becomes a general scanner or persistent organization reader.

For high-volume delegated histories keep a durable ordered checkpoint and unsettled windows. Retire detailed rows only under an approved retention rule after all importers agree. Preserve compact, authenticated replay barriers for every closed generation. A very old report for a retired stream is reviewed against the archived receipt and never applied as a new live effect.

#### D1 receipt example

```sql
CREATE TABLE credential_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode IN ('live','test')),
  transaction_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('decision','write','delivery','closure')),
  stream_id TEXT, sequence INTEGER,
  effect_digest BLOB NOT NULL CHECK (length(effect_digest)=32),
  proof_ref TEXT NOT NULL, verifier_ref TEXT NOT NULL,
  created_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN ('verified','posted','disputed')),
  CHECK ((stream_id IS NULL AND sequence IS NULL) OR
         (stream_id IS NOT NULL AND sequence IS NOT NULL AND sequence > 0)),
  UNIQUE (org_id,mode,id),
  UNIQUE (org_id,mode,transaction_id,role),
  UNIQUE (org_id,mode,stream_id,sequence),
  FOREIGN KEY (org_id,mode,transaction_id)
    REFERENCES credential_transactions(org_id,mode,id),
  FOREIGN KEY (org_id,mode,stream_id) REFERENCES credential_streams(org_id,mode,id)
);
CREATE INDEX receipt_disposition
  ON credential_receipts(org_id,mode,disposition,created_at);
```

The stream row includes the generation. Unsequenced decision receipts use nulls. A proof's immutable fields never change on a disposition transition. Keep additional delivery attempts in the observation history. A signed, yet unverified, item belongs in the intake or exception table. Two valid signatures over identical semantics are one effect.

### Ticket, access and transit records

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `event_seats` | `event_id → scan_events, occurrence_ref, section, row_label, seat_label, state` | Unique event/occurrence/section/row/seat. A new performance gets separate inventory. |
| `ticket_reservations` | `event_id, seat_id?, pass_id?, right_id?, order_ref, unit_no, expires_at?, version, state` | Unique order/unit and one open claim per non-null seat. Enforce event match on seat and admission. Never use shared-null uniqueness to count general admission. |
| `admission_passages` | `transaction_id, effect_id, event_id, gate_ref, scan_id?, direction, state, sensor_ref?, observed_at?` | One authorization per effect and direction, one observed use per sensor event. A retained unresolved authorization still reserves capacity. |
| Access model | `access_controllers`, `access_controller_ports`, `access_bindings`, `access_leases`, `access_observations` | [Controller keys, scope and generation rules](#22-physical-access-control) |
| Transit model | `transit_networks`, `transit_fare_versions`, `transit_media`, `transit_taps`, `transit_journeys`, `transit_fare_events` | [Network, tariff, media and fare constraints](#23-transit-and-fare-collection) |

### Processor operations in D1

| Table | Required fields and links | Key or invariant |
| --- | --- | --- |
| `payment_merchants` | `provider, account_ref, agreement_version, capabilities_digest, jurisdiction, state` | Verified account ownership. Unique provider/mode/account digest across tenants in this program. |
| `payment_customers` | `merchant_id, subject_id, customer_ref, state` | Unique merchant/customer and merchant/subject. Protect reference. |
| `payment_setups` | `customer_id, merchant_id, checkout_session_ref, setup_intent_ref?, approved_use, terms_digest, expires_at, state` | Unique protected provider/account/mode Session and SetupIntent references. Verify completion before attaching the result. |
| `payment_provider_objects` | `merchant_id, object_kind, object_ref_digest, purpose, owner_ref, verified_at` | Unique processor/account/mode/kind/object across ticket and merchandise flows. One trusted purpose per object. |
| `payment_methods` | `customer_id, merchant_id, method_ref, display_ref, usage, version, state` | Unique merchant/provider-method digest. Composite FK to customer in that merchant. Disable superseded versions. |
| `payment_agreements` | `customer_id, method_id, merchant_id, purpose, currency, revision, terms_ref, proof_ref, cap_minor, period_limit_minor, validity, state` | Match customer/merchant/method. Unique revision, independent cancellation. `payment_preferences` holds one current agreement per customer/purpose/currency. |
| `payment_orders` | `merchant_id, seller_order_ref, transaction_id?, amount_minor, currency, items_digest, confirmation_ref?, status, captured_minor, refund_pending_minor, refunded_minor` | Unique merchant/order. Bind the scoped transaction FK once at intent creation and attach a confirmation reference once at approval. Preserve new challenges under that transaction. Require both before provider submission. Require positive amount, and cumulative pending plus completed refunds ≤ captured unless separately funded adjustment. |
| `payment_attempts` | `order_id, agreement_id, agreement_revision, attempt_no, approval_digest, initiation_kind, checkout_session_ref?, provider_intent_ref?, operation_key, state, capture_before?, last_checked_at` | Unique order/attempt, scoped processor intent and stable operation key. At most one unresolved attempt per order. No further collection after success. |
| `payment_limits` | `agreement_id, window_start, window_end, reserved_minor, used_minor, version` | One aggregate per fixed window. Rolling rules require an indexed sum over immutable attempt facts plus pending reservations in the same serialized decision. |
| `payment_provider_events` | `merchant_id, provider_event_id, event_kind, object_ref, digest, received_at, state, sealed_ref?` | Unique provider/account/mode/event. Deduplicate semantic effects separately. |
| `payment_refunds` and `payment_disputes` | Order and charge reference, amount, state, evidence reference, external ID, response deadline, previous event | Unique provider/account/mode/object and request key. Statement-level matching through `payment_payout_items` keyed by provider balance transaction. |
| `payment_credit_allocations` | `merchant_id, customer_id, agreement_id, revision, site_id, terminal_id?, writer_ref, parent_id?, generation, ceiling_minor, issued_minor, spent_minor, exposure_minor, seq, expires_at, close_ref?, state` | Unique writer/generation and one active slice per partition. Reserve disjoint customer, terminal and site caps before release. Enforce outstanding reservations plus spend within each ceiling. No reuse of unclosed exposure. |
| `payment_obligations` | `merchant_id, order_id, agreement_revision, credit_allocation_id, receipt_id, amount_minor, due_at, status, collection_ref?` | One merchant claim per order. No posting of uncollected credit as cash. A new collection requires its own authorization. |

Update local payment state and enqueue a provider instruction in the same grant. Reserve refund amounts before submission. A failed or unknown reply must pass the provider's authoritative resolution rules before reallocation. Sale, refund, dispute and settlement observations each have their own durable identity.

### Monetary books at the financial authority

Use one database for a legal program's active book. Require `book_id` on every child and composite foreign keys. Enforce program, mode, legal entity and currency consistency. A participating cross-organization merchant appears by a scoped contract reference on the operator’s book. No general D1 query can post there.

| Record | Key fields and constraints |
| --- | --- |
| `value_books` | Unique operator/program/mode/currency, exponent, region, status, close watermark, signed policy digest. Currency immutable. |
| `value_wallets` | Book, program subject reference, holder proof, status and authorization version. Unique controller reference per wallet. Additional controlled parties in `value_wallet_parties` with role and term. |
| `ledger_accounts` | Book, account ID, owner kind and scoped owner, purpose, fund class, normal side, floor, status, projection version and total debit/credit. Unique book/owner/purpose/class/partition. |
| `ledger_journals` | Book, journal ID, operation, business reference, immutable request digest, original journal ID where applicable, posting date, actor and receipt reference. Unique book/operation/business reference. Preserve the original posting period. |
| `ledger_lines` | Book, journal, ordinal, account, side and positive `amount_minor`. Composite FKs to journal and account. Account/posted sequence index. Per-journal debit sum equals credit sum. |
| `value_lots` and `value_lot_uses` | Source load journal, restriction class, usable amount, expiry policy. Unique journal/line/lot consumption. Track refunds against actual lots. |
| `value_holds` | Wallet, order, amount, reserve journal, due time and terminal journal. Unique order/hold. Capture plus release equals amount at close. |
| `value_allocations` | Wallet, dedicated reserve account, writer kind, credential or site reference, generation, ceiling, last posted counter, posted spend, proved return and state. One active assignment per writer slot. Spend plus return ≤ ceiling. |
| `value_receipts` | Allocation, generation, counter, transaction ID, amount, resulting amount, merchant, effect digest, authorized evidence reference and posting journal. Unique allocation/generation/counter and transaction ID within book. |
| `merchant_settlements` and `settlement_items` | Merchant, close range, currency, gross, fees, reserves, refunds, net, bank instruction ID and status. Globally unique (book, journal, line, split ordinal) across all cutoff dates. Claim each payable component atomically with the instruction. Retries use its ID, reversals use compensating lines. |
| `value_cases` and `ledger_outbox` | Disputes, gaps, hold resolution and loss decisions reference original journals. Each exported posting has a unique destination, business ID and ordinal. |

Representative financial SQL uses PostgreSQL. `ledger_journals` and `ledger_accounts` each provide `UNIQUE(book_id,id)`. Production ownership forbids direct inserts by the application web principal.

```sql
CREATE TABLE ledger_lines (
  book_id uuid NOT NULL,
  journal_id uuid NOT NULL,
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 64),
  account_id uuid NOT NULL,
  side char(1) NOT NULL CHECK (side IN ('D','C')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (book_id,journal_id,ordinal),
  FOREIGN KEY (book_id,journal_id) REFERENCES ledger_journals(book_id,id),
  FOREIGN KEY (book_id,account_id) REFERENCES ledger_accounts(book_id,id)
);
CREATE INDEX ledger_lines_account
  ON ledger_lines(book_id,account_id,journal_id);
```

**Posting boundary.** This row definition cannot enforce a sum across rows. Use a restricted posting procedure plus a deferred constraint check on the journal and lines at commit. Reject a journal with fewer than two lines, missing accounts, mixed books, a nonzero sum, projection overflow or a breached floor. Use wider exact aggregate arithmetic. Serializably claim the unique business reference, compare the immutable digest on replay, validate involved wallets and allocation, lock projections in stable order, append all lines and effects, update totals and insert the outbox. Forbid UPDATE and DELETE of posted journals and lines, including by routine maintenance roles. Privileged correction is a counter-entry with reason and approvers. Rebuild projections from ordered immutable facts and verify a zero trial balance before reopening after restore.

All referenced but externally owned IDs are opaque and authenticated through a service receipt. A projection in another store can be temporarily behind. Missing receipts, lost acknowledgements or unverified external IDs cannot create a new spendable balance. The [USD example](#24-stored-value-allocations-and-settlement) is the minimum acceptance fixture.

---

## 34. API, bridge and event contracts

**Proposed additions.** Keep the published `/api/v1` API, scope boundaries, `src/shared/contracts/scan-act.ts:ScanInputSchema`, existing `TagReadSchema`, sealed code batch, badge sign-in and legacy bridge version intact. Give credential transactions their own typed routes and internal adapter to the same scan service. Avoid adding a union variant that an older reader could accidentally coerce to a UID.

### Channel rules

- `src/worker/platform/openapi.ts:register` owns request and response declarations. Apply the existing API version, origin, CSRF, key, test/live, SSO, native session, plan and rate guards. The actor derives mode and tenant. Compare the signed fields to those values. Do not select them from an untrusted payload.
- Preserve `docs/api.md` conventions. New scan writes take a body `idempotencyKey` using `scan-base.ts:UuidV7Schema`. Other external writes take `Idempotency-Key`, 1–200 characters. Use `If-Match` for expected versions on administrative mutation. Issuance and settlement do not accept API keys from browsers.
- Separate a business `transactionId` from a per-step idempotency key. Preallocate UUIDv7 operation IDs under signed reader authority if offline. Uniqueness is enforced at the owning writer. A retry reuses the same semantic input. Same principal, method, resource and key with a different semantic request returns `422 IDEMPOTENCY_KEY_REUSED`. Keep existing endpoint-specific differences unchanged. Cache only non-secret status and proof references. A lost secret-bearing enrollment response requires authenticated status or re-enrollment.
- Scope a signed terminal request to endpoint and operation, reader generation, scanner, tenant, mode, session and transaction. Authorize the receiving endpoint independently of possession of an intent. Refuse a foreign ID with a scoped absence response and rate limit repeated invalid proofs. No client-supplied `assurance`, `approved`, `balance` or `cardType` claim determines a grant.
- Validate encoded and decoded sizes before parsing nested records. For new scanner routes limit each proof envelope to 8 KiB decoded, batches to 32 items and 256 KiB encoded body, whichever comes first. Keep the existing scan code batch limit of 50 unchanged. Use separate upload throttles and bounded decompression. Secret-bearing responses require private no-store handling.
- Keep personal signing separate. Use a fresh authenticated client and a single-purpose upload bound to request, proof role, approved digest, length and algorithm. Allow up to 256 KiB per detached CMS proof including chain and time evidence, up to three approved proofs per request. Reject excess before parsing. Larger archival documents remain in a separate encrypted store referenced by immutable digest and length. Never truncate a chain to fit a scanner field.

### Proposed routes

Paths relative to `/api/v1` unless marked. “Session” means the current organization-scoped authenticated caller with the named capability. “Fresh” adds strict session and recent step-up, independent of staff authority. Installations prove possession of a registered key in addition to required device credentials. These grants do not imply one another.

| Method and path | Principal | Result |
| --- | --- | --- |
| `POST /platform/carrier-lots`, `GET /platform/carrier-lots/{id}` | Restricted inventory operator, fresh and bureau co-approval for release | Accepted manifest, component and quarantine counts. No tenant directory. |
| `POST /credential-issuers`, `POST /credential-issuers/{id}/trust-revisions` | Issuer administrator, fresh plus independent trust approver | Stage issuer, pinned purposes and version. No raw roots. |
| `GET /credentials`, `GET /credentials/{id}` | Session or new `credentials:read` | Scoped status, audience and pending work. No cross-issuer inventory. |
| `POST /credential-jobs`, `GET /credential-jobs/{id}` | Fresh issuer operator or explicit `credentials:issue` for constrained issuer requests | Typed preparation, target and state. A key may request an allowed issue, never approve its own trust update. |
| `POST /scan/credential-jobs/{id}/steps` | Assigned reader and current authorized scanner actor with job lease | One verified scanner job step |
| `POST /credential-stations/{id}/steps` | Separately enrolled bureau station and operator with exclusive, signed job lease | One authorized relay step or verified status. No public APDU endpoint. |
| `POST /credentials/{id}/bindings`, `POST /credentials/{id}/suspensions`, `POST /credentials/{id}/revocations` | Named issuer role or explicit `credentials:manage` within allowed issuer scope. Wider reassignment requires fresh human approval. | Versioned binding or revocation and delivery progress |
| `POST /me/carrier-claims`, `GET /me/carriers`, `POST /me/carriers/{id}/loss-reports` | Authenticated holder. Fresh for claim. Emergency suspension remains available to an authenticated owner. | Private custody result and per-issuer propagation, no transfer by possession |
| `GET /me/carrier-claims/{id}`, `POST /me/carrier-claims/{id}/steps` | Fresh holder, scoped temporary relay key and private claim lease tied to this fulfillment | Only the authorized claim, proof or update step. No general installation role. |
| `POST /me/disclosure-consents`, `DELETE /me/disclosure-consents/{id}` | Strict account plus fresh approval | Consent receipt or withdrawal, no raw evidence |
| `POST /credential-readers`, `POST /credential-readers/{id}/policies` | Fresh scanner administrator, trusted installation enrollment or signed policy review | Endorsement, service and firmware allow-list. Initial device possession alone insufficient. |
| `POST /scan/credential-intents` | `requireScanActor` with approved reader, purpose and staff, including a commissioned terminal acting with a scanner credential | One short-lived signed intent, normally 30 seconds to present. Expired proof or changed consequences require a fresh challenge. |
| `POST /scan/credential-transactions/{id}/presentations` | Same actor and reader, live intent | Verify and evaluate. For an authorized automatic action, commit once. Otherwise return choice, pending or refusal. |
| `POST /scan/credential-transactions/{id}/choices` | Same scoped actor with valid continuation and required customer approval | Pin specific effects and authorization. Require fresh proof for retap or new consequence. |
| `POST /scan/credential-transactions/{id}/receipts`, `POST /scan/credential-transactions/{id}/recoveries` | Restricted upload or reconciliation guard with original operation and authorized proof | Import evidence of an existing write or request an authenticated status instruction. Never renew a debit. |
| `GET /scan/credential-transactions/{id}` | Authorized original installation or scoped recovery supervisor | Stable result or pending state. Only the original live actor and installation may read a private chooser. No new effect. |
| `GET /scan/credential-transactions/{id}/choices?cursor=…` | Original live scanner actor, installation and unexpired signed scope | Up to 32 opaque choices, a signed continuation and optional `nextCursor`. No choices for recovery, display-only or legacy clients. |
| `GET /scan/credential-bundles/{id}`, `POST /scan/credential-batches` | Commissioned installation with approved upload or local decision role | Authenticated policy bundle or per-item evidence dispositions and contiguous checkpoints |
| `POST /credential-sites/{id}/allocations`, `POST /credential-allocations/{id}/closures` | Fresh venue operator plus signed receiving or closing authority | Fenced service delegation. No monetary balance mutation. |
| `GET /me/value-wallets`, `POST /me/value-wallets/{id}/allocations` | Strict holder, fresh for monetary action plus financial authorization | Available, held and outstanding reserve. Allocation issues a controlled load job. |
| `POST /payment-merchants`, `GET /payment-merchants/{id}` | Fresh seller administrator | Verified onboarding handoff and capabilities |
| `POST /me/payment-setups`, `POST /me/payment-agreements`, `DELETE /me/payment-agreements/{id}` | Strict holder and fresh method or agreement approval | Hosted setup, versioned consent or revocation. No PSP credential returned to merchant. |
| `POST /payment-orders`, `GET /payment-orders/{id}` | Authenticated merchant POS or `payments:orders` constrained to a seller | Fixed quote and status. Opening an order cannot collect it. |
| `POST /me/payment-orders/{id}/confirmations` | Holder for this order, fresh as required | Record approval, return action handoff, provider state or receipt. Approved express decisions use an internal service. |
| `POST /payment-orders/{id}/refunds`, `GET /settlements` | Fresh refund operator with approval thresholds, reporting session or `settlements:read` on GET only | Reserved refund or settlement view. Separate privileges for payout or payee change. |
| `POST /hooks/payments/stripe` outside API prefix | Verified provider webhook only | Persist scoped event before success response |
| `/access-control/controllers` and `/transit/networks/{id}` | See [controller](#22-physical-access-control) and [fare](#23-transit-and-fare-collection) operations | Signed policy, observation and fare events. `transit:read` is aggregate reporting only. |
| `/me/certificates` and `/me/signing-requests` | Fresh strict session and separate trusted signing client | [Approval and verification](#27-personal-signing-and-service-authentication). Never part of the ordinary scanner union. |

#### Mount before registering routes

In `src/worker/modules/scan/routes-guards.ts:mountScanGuards` add explicit `router.use` entries for every new path and method. For live intent, presentation and choice require `requireScanActor` with the correct operation capability plus actor, device, reader, purpose and staff gates. Registration alone does not attach the guard. Update the closed native session inventories in `src/shared/contracts/app-session-{scope,routes}.ts` for authorized live flows. `scan-kiosk-api.ts:KIOSK_ALLOWED_ENDPOINTS` remains closed. A guest kiosk receives a minimal mediated result only, with no access to staff enrollment or recovery. Keep the POST allow-list in `guard-api-key.ts:KEY_ROUTE` and `routes-key-access.ts:tillKeyAccess` unchanged. A till needs an enrolled scanner credential and reader proof for these new operations. No new scan operation accepts an API key alone.

For historical batches, receipts and recovery use a new inventoried `requireCredentialImport` guard. Require an independently enrolled submitter or recovery officer and proof under the historic reader and allocation at decision time, with site and tenant fences. Do not refresh scanner activity, require today's shift to be open, resurrect a terminal session, waive present revocation for a new use or broaden `guard-session-admits.ts` exceptions. Preserve the original actor. Never infer current staff approval from the upload. Review `guard-credential.ts`, `guard-type.ts` and `session-closed-retry.ts` interactions. A lost installation may submit only through a trusted recovery principal which quarantines uncertain evidence. Limit recovery instructions to STATUS and issuer-authorized read-back.

#### Transaction state

Persist each version of the signed intent, challenge, choice, single-use write authorization and result in `credential_transaction_steps`. Bind the original semantic digest and stable child scan IDs to the parent. A later intent for the same order cannot change price or merchant. For a card writer, a successful presentation or choice only releases a narrowly bounded mutation authorization to the trusted reader. Mark the operation pending before release. The reader journals the fixed effect, executes it once and submits its verified receipt. Only that result can close the pending effect. Disconnected terminals follow the equivalent delegated state machine locally. A lost authorization reply, expired challenge or staff logout can lead to recovery, never a new write permission while the old one might still commit. A changed consequence requires a separate confirmed instruction after positive closure.

### Typed intent and evidence

Representative TypeScript and Zod for `src/shared/contracts/scan-credentials.ts`. Import `z` from Zod, `IdSchema`, `ModeSchema` and `TimestampSchema` from `common.ts`, and `UuidV7Schema` from `scan-base.ts`. The issuer validates scope-specific requirements in addition to shape. Internal IDs mapped onto the radio must be 16 bytes. Map legacy opaque IDs through a scoped wire reference without changing their persisted identity.

```ts
const Purpose = z.enum([
  'admission', 'access', 'value', 'transit', 'purchase', 'identity', 'enroll'
])
const Profile = z.enum(['basic', 'sun', 'java', 'desfire'])
const B64 = z.string().regex(/^[A-Za-z0-9_-]+$/)
const U32 = z.number().int().min(0).max(4294967295)
const Amount = z.number().int().min(1).max(2147483647)

export const CredentialStartSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  readerId: UuidV7Schema,
  purpose: Purpose,
  actionId: z.string().min(1).max(32),
  resourceId: IdSchema,
  quantity: z.number().int().min(1).max(10),
  orderId: UuidV7Schema.optional()
}).refine(x => (x.purpose === 'purchase') === (x.orderId !== undefined))

export const CredentialIntentSchema = z.strictObject({
  version: z.literal(1),
  transactionId: UuidV7Schema,
  orgId: IdSchema, mode: ModeSchema,
  audienceId: UuidV7Schema, readerId: UuidV7Schema,
  scannerId: IdSchema, sessionId: IdSchema,
  purpose: Purpose, actionId: z.string().min(1).max(32), resourceId: IdSchema,
  quantity: z.number().int().min(1).max(10),
  policyVersion: U32, authorityGeneration: U32,
  challenge: B64.length(22), intentSalt: B64.length(22), expiresAt: TimestampSchema,
  policyDigest: B64.length(43), termsDigest: B64.length(43),
  profiles: z.array(Profile).min(1).max(4),
  purchase: z.strictObject({
    orderId: UuidV7Schema, merchantId: UuidV7Schema,
    amountMinor: Amount, currency: z.string().regex(/^[A-Z]{3}$/)
  }).optional()
}).refine(x => (x.purpose === 'purchase') === (x.purchase !== undefined))

export const CredentialEvidenceSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  transactionId: UuidV7Schema, readerId: UuidV7Schema,
  profile: Profile, intentDigest: B64.length(43),
  readerGeneration: U32, readerSequence: U32,
  envelope: B64.max(10923)
})
export type CredentialIntent = z.infer<typeof CredentialIntentSchema>
export type CredentialEvidence = z.infer<typeof CredentialEvidenceSchema>
```

Use a separate authorized origin schema for a holder enrollment or controller without a scanning session. Its signed authority and purpose must identify that origin instead of inventing scanner IDs. Never let the caller choose which origin guard to bypass. The start schema above is specific to `/scan`. The shared result and bridge interface are defined in [reader architecture](#14-one-scan-across-five-credential-profiles).

**Intent encoding.** Keep the JSON DTO for validation. Sign the deterministic CBOR map of these exact property names and values using [the COSE profile](#11-card-data-formats-and-interoperability-vectors), without absent optionals, empty fields or unrecognized keys. Require canonical unpadded base64url fields and exactly 16 decoded bytes each for the challenge and the independent random `intentSalt`, and 32 digest bytes. Keep the salt inside the private signed intent. Only its enclosing intent digest goes over the public radio channel. Enforce positive active versions, supported currency, distinct allowed profiles in order and known product and purpose. Use Unix ms in this map. Round expiry down to seconds for the radio. Resolve `policyDigest` and `termsDigest` against signed, bounded local or online material. These objects specify the reader routes, evidence floor, resource, restrictions, approval policy, allowed direction, event, location, order lines and any fare terms. Refuse if missing. The NFC request commits to the exact signed payload digest. Never reserialize untrusted JSON to decide what was signed.

**Evidence intake.** The host sends a signed device envelope sealed to the intended service. Bind endpoint, intent and reader generation/sequence in protected content. Require the profile-specific variant inside that signature. A Basic read carries the normalized tag input. SUN carries the original, unmodified dynamic read. Java carries the reader request and card-signed response, issuer certificate, relevant grants and committed receipt where applicable. DESFire carries the application identity and approved HSM verification result or SAM-backed terminal witness with needed protected commit evidence. Secure messaging keys and unrestricted protocol transcripts stay outside the page and logs. An ordinary reader signature alone cannot stand in for card evidence. Use the session validation procedure for each profile. Reject noncanonical base64url, mismatched inner and outer fields, excessive depth, duplicated keys, no-op extensions and an unmatched transaction path.

#### Example admission and selection

Synthetic paired scanner starts the exact game admission. The server loads mode, audience and event from the paired session. The authenticated host receives the intent bytes separately. The submitted quantity can be reduced only by an explicit new approval and revised intent.

```json
{
  "idempotencyKey": "019d6567-2020-7123-8000-000000000011",
  "readerId": "019d6567-2020-7123-8000-000000000012",
  "purpose": "admission",
  "actionId": "entry",
  "resourceId": "game-a",
  "quantity": 1
}
```

The terminal receives a display projection. Privately scoped authorized choice details are returned by authenticated status. The tokens are illustrative opaque references, usable only by this actor for the named transaction, version and expiry.

```json
{
  "transactionId": "019d6567-2020-7123-8000-000000000013",
  "state": "choice",
  "reason": "SEAT_CHOICE",
  "continuation": "synthetic-bound-continuation",
  "expiresAt": 1798761660000,
  "choices": [
    {"token": "example_A12", "label": "Section A · Seat 12"},
    {"token": "example_A13", "label": "Section A · Seat 13"}
  ]
}
```

```json
{
  "idempotencyKey": "019d6567-2020-7123-8000-000000000014",
  "selection": ["example_A12"],
  "continuation": "synthetic-bound-continuation"
}
```

The service checks continuity, current reader and requester, holder version, policy and choice revision. A server-only choice may complete after removal within the verified scope and proof lifetime. An inline consume can finish in the authorized RF session. Require fresh authority and card proof for a new card session, expired proof or a change to the approved intent or consequences. A client cannot supply an alternate pass, price or AID. The final projection is `{"transactionId":"019d6567-2020-7123-8000-000000000013","state":"approved","receiptId":"019d6567-2020-7123-8000-000000000015"}`. A repeated status request returns that result, never a second authorization to operate a gate.

#### Batch reconciliation

A batch has a scan-style key, authenticated installation, journal generation and bounded `items`. Each item has its own transaction ID, persistent reader sequence, exact signed decision, receipt or absence and encrypted evidence. Reject malformed or foreign envelopes before import. For a valid batch return per-item status and the highest durably accepted **contiguous** sequence. Separate delegated card-stream acknowledgements from reader upload custody. A response projection with proofs omitted for readability follows.

```json
{
  "readerId": "019d6567-2020-7123-8000-000000000012",
  "readerGeneration": 3,
  "items": [
    {"readerSequence": 40, "state": "duplicate"},
    {"readerSequence": 42, "state": "pending_gap"}
  ],
  "through": 40,
  "missing": [{"from": 41, "through": 41}]
}
```

After recovering 41 the consumer verifies both effects and can advance to 42. A projection alone never frees the card log. Verify the signed issuer ACK for the precise stream. `received` is custody, `accepted` is the durable applied result, `duplicate` preserves original state, `pending_gap` is retained, `rejected` and `disputed` require the documented negative outcome or review. A valid historical debit is never discarded merely because a current credential expired.

### SDK and webhook compatibility

Add `credentials:read`, `credentials:issue`, `credentials:manage`, `payments:orders`, `settlements:read` and `transit:read` to the coordinated `ApiScopeSchema` change. Map to new role capabilities in `src/shared/contracts/org-membership.ts` and `platform/api-scopes.ts`. Update `api-keys.ts:MINTABLE_SCOPES`, `platform/api-scopes.ts:presetScope` exclusions, and `modules/api-keys/access.ts:CHILD_NEVER` for privileged scopes. Apply `CREDENTIAL_SCOPES` to the explicitly live-only organization issuance and management keys. Keep test issuance on independent test identities and simulated stations. Restrict issue, manage and order capabilities to explicitly named tenant keys and approved programs. No implicit inheritance from an admin preset or parent API key. Existing `scans:write` can identify an approved named till with `x-passbook-device` under current limits. It cannot impersonate the reader or a customer. Keep personal, operator and private service operations off public API keys.

For key-callable operations add examples, named operations, replay behavior and error codes to OpenAPI. Generate TypeScript, Python and Go clients, review CLI and webhook helpers and preserve unknown event tolerance. A partner SDK can request a job, query status and verify a supported event. It cannot bypass the native host, HSM or site authority.

Extend `src/shared/contracts/webhooks-events.ts:{WEBHOOK_EVENT_TYPES,WEBHOOK_DATA_SCHEMAS,WebhookEventSchema}`, labels, sample and replay paths. Explicitly exclude confidential types from the default `OutboundEventTypeSchema` connector expansion. Add opt-in tenant events such as `credential.suspended`, `credential.job_completed`, `credential.receipt_disputed` and `payment.order_changed` under an approved API version. No payment method, issuer key, raw identifier, subject profile or personal signing data. The sample version is proposed. Keep existing endpoint versions unchanged.

```json
{
  "id": "019d6567-2020-7123-8000-000000000019",
  "type": "payment.order_changed",
  "apiVersion": "2026-12-26",
  "createdAt": 1798761700000,
  "orgId": "019d6567-2020-7123-8000-000000000020",
  "mode": "test",
  "pass": null,
  "data": {
    "orderId": "019d6567-2020-7123-8000-000000000021",
    "revision": 4,
    "status": "captured"
  }
}
```

Keep the 8,192-byte webhook limit and existing `x-passbook-event-id`, `x-passbook-event-type`, `x-passbook-timestamp` and `x-passbook-signature`. The timestamp is seconds for each delivery. Authenticate the raw body, tolerate key rotation and deduplicate event ID and business revision. An out-of-order observer retrieves current authorized state. A customer webhook cannot authorize passage, issue a key or post money.

### Failure contract

Normal refusal and choice are decision results. Return 202 when unresolved work has a durable status resource. A lost response is queried with the original identity. Reject auth, schema and state errors through `application/problem+json` and a stable code. Do not include personal or cryptographic material in `detail`.

| Condition | Handling |
| --- | --- |
| Invalid principal or permission | 401 or 403. Foreign resource uses the scoped 404 policy. |
| Stale choice or changed authority | 409 `CREDENTIAL_SELECTION_STALE`, refresh with new consent if needed. Administrative stale version uses 412 `VERSION_CONFLICT`. |
| Unsupported proof or client | Refused `CREDENTIAL_READER_UNSUPPORTED`. Never retry at a weaker level. |
| Previously submitted incomplete request | Return known status or current `409 IDEMPOTENCY_IN_PROGRESS` per operation. Never issue a new effect on receipt uncertainty. |
| Invalid or oversized envelope | 422 `VALIDATION` or 413 at the size gate. No partial interpretation. |
| Provider unavailable or local quota full | Consult existing operation status, respect `Retry-After` on 429, stop new mutations until safe. |
| Conflicting counter | Durable disputed result and incident. Never choose the last arrival. |

Register codes, API version changes, privacy classes, feature flags, route and operation inventories and the dated branch changelog together at implementation time. No endpoint above exists simply because it appears in this design.

---

## 35. Procurement and product acceptance

**Decision.** Reuse the owned phones and ACR1555U. Select two independent test readers and test SAMs for interruption and disconnected-reader work. Commission matched plain and combined Java Card samples through a bureau before freezing the product. Offer the combined edition only where an operator has authorized an application and the deployed readers can address it. Keep simple tags and standalone DESFire as separate order lines. See [platform selection](#08-card-platforms-and-procurement-baseline), [combined card](#13-combined-java-card-and-desfire-credentials) and [dated prices](#36-cost-model).

The following is an engineering specification for evaluation and tender, reviewed 26 December 2026 UTC. No supplier has been contacted. Proposed quantities are test coverage choices. They are neither supplier minimums nor statistical quality guarantees.

### Equipment by role

| Role | Candidate and quantity | Conditions before use |
| --- | --- | --- |
| Individual developer | One owned iPhone, one Android NFC phone, one computer and owned [ACR1555U](#17-desktop-pcsc-and-the-acr1555u). Add one [ACS ACR39U-UF](https://www.acs.com.hk/en/products/422/acr39u-uf-smart-card-reader/) and one [NXP SAMAV3-CLRC663](https://www.nxp.com/design/design-center/development-boards-and-designs/MIFSAMAV3-DEV-KIT). | Full-size contact T=0/T=1 permits issuer testing on a suitable card. Check USB-C host, driver and vendor firmware. Use non-production domains only. |
| Shared RF and SAM lab | Add a second computer, one [ACR1552U](https://www.acs.com.hk/en/products/575/), second ACR39U-UF and second kit. Share the 34-card [development basket](#36-cost-model). | M1 is USB-A, MF USB-C. Pin each transport and firmware. Two hosts permit independent journals, clocks, policy generations and reset tests. Obtain a controlled field interrupter and calibrated RF test service before qualification. |
| Mobile enrollment, staff and event scanning | One managed handset per staffed lane plus charged spare capacity. Built-in NFC and camera first. Optional ACR1555U only on qualified USB or BLE combinations. | Survey oldest supported and current OS, antenna location, battery, case, thermal throttling, MDM and offline restart. See [iOS](#15-ios-reader-integration) and [Android](#16-android-reader-integration). No blanket support for external slots. |
| Front desk and personalization | One managed host, ACR1552U RF, ACR39U-UF contact and privacy display per station. Privileged inventory station separate from reception. | Isolate one card. Require PC/SC driver signing, independent reset and limited local service. Verify fixed stock, signed jobs and operator role. A SAM occupies its own slot. |
| Concessions and POS | One PassBook reader plus customer display per till. Separate [Stripe S700](https://stripe.com/terminal/s700) only if accepting bank cards through that approved channel. | No open-loop terminal required just to collect a permitted linked reference online. Obtain merchant, country, SDK and offline processing approvals separately. |
| Self-service, lockers and equipment | [ACS ACM1552U-Z2](https://www.acs.com.hk/en/products/587/acm1552u-z2-small-nfc-reader-module/) USB module with a protected host. [ELATEC TWN4 MultiTech 3 M LF HF](https://www.elatec-rfid.com/en-us/product-detail/twn4-multitech-3-m-lf-hf) for an embedded SAM alternative. | Quote enclosure, controller, compartment sensor, clock, journal, watchdog, optical reader and independent secure module as applicable. Test firmware APIs, actual SAM form and RF through the final fascia. |
| Door or hotel integration | [STid Architect ARC-W33-A/PH5-7OS/y](https://stid-security.com/products/architect-reader/) secure private ID option per presentation side. Evaluate [AXIS A1210](https://help.axis.com/en-us/axis-a1210) as a one-door controller candidate. | Bid as an integrated OSDP Secure Channel system with the operator. Prove the pair, site provisioned keys, protected file read, no serial fallback, schedules, sensor feedback, supervised power and safety sign-off. Reject serial-only 103 model. |
| Turnstile, vehicle validator | [ACS ACR350](https://www.acs.com.hk/en/products/544/acr350-secure-validator-with-qr-code-scanner/) Linux validator with QR, Ethernet and four SIM-sized SAM positions. One per lane or boarding point plus depot and spare units. | Require application loading and maintenance rights, operator SAMs, protected policy time, durable storage, mounting, power conditioning, service plan, signed update and telemetry. Prove GPIO and validator integration with the actual lane controller. |
| Inspection | One managed handheld per inspector, optional paired SAM-equipped reader for symmetric proof. | Verify read-only credential and signed receipt paths in a dead zone. No marking a second entry or debit. |
| Venue coordination | Resilient LAN, secured local host with durable mirrored storage, UPS and monitored clock. Add a spare with fenced takeover for high-availability sites. | Size against peak receipts and queue duration. Prove exclusive writer authority through partition and failover. A replica cannot independently sell the same quota. |
| Short-run printing | [IDP SMART-21S 653311K](https://catalog.idpprinters.com/view/635054475), manually fed flat stock. | Validate printable surface, thickness, temperature, color wear, residual ribbon data and RF after printing. Use bureau printing for contact modules or textured stock unless qualified. |
| Factory issuance | Contract secure bureau with [Entrust MX6100](https://www.entrust.com/sites/default/files/documentation/brochures/mx6100-card-issuance-system-overview-br.pdf) or equivalent contact, contactless and dual-interface couplers, integrated print inspection and isolated reject bin. | Prefer a service contract to owning a personalization line. Test actual software, couplers, routing, key custody, signed inventory output and rejection recovery. Equipment capabilities alone cannot establish issuer control. |

The desktop and mobile transports already have different permissions. The PC/SC starting point is `sdk/python/src/passbook/station/_card.py` and the preview [tag station guide](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/docs/developers/guides/tag-station.md). Its existing Live programming authority has no place on a development fixture. Keep offline sample fixtures isolated until a dedicated test issuance path exists. Qualify `src/web/scan/input/reader/reader-source.ts` and each native bridge independently through the [reader contract](#14-one-scan-across-five-credential-profiles). [Embedded deployments](#18-dedicated-readers-and-controllers) require controller-specific evidence.

#### Secure access modules and issuer keys

- For PC/SC testing, require the kit's ID-1 SAM format or compatible adapter. [NXP AN12695 p. 13](https://www.nxp.com/docs/en/application-note/AN12695.pdf) shows a separate contact PC/SC path. An MCU is outside this desktop path. For the shield, require revision 1V1 or a supported successor, matched host and applicable lab approvals. [UM11316 §§8–9](https://www.nxp.com/docs/en/user-guide/UM11316.pdf) records a reset problem on 1V0. Count no embedded host in the starter subtotal.
- For field readers, request an issuer-controlled [MIFARE SAM AV3](https://www.nxp.com/products/MIFSAMAV3) with the right firmware and cut. [CardLogix](https://www.cardlogix.com/product/nxp-mifare-sam-av3-card-secure-access-module/) offers 2FF and 3FF. Specify contact voltage, T=1 and reset behavior for **each** slot. The ACR1552U lists class A at 5 V. Verify the [ACR1555U documentation discrepancy](#17-desktop-pcsc-and-the-acr1555u) by hardware revision before insertion. [AN12701 §2](https://www.nxp.com/docs/en/application-note/AN12701.pdf) documents SAM supply considerations.
- Require authenticated host sessions, authorized functions, limited issuer scope and key rotation. Count actual key entries, versions, host administration and rotation reserve against the advertised 128 symmetric entries. Do not assume 128 tenants. [AN12696](https://www.nxp.com/docs/en/application-note/AN12696.pdf) describes DESFire support. Prove EV3 authentication, protected data, receipt and policy commands against the ordered card. Use host-mediated operation for generic readers. X-mode requires a documented direct RF front-end connection.
- For production request two separately hosted [Thales Luna Network S750](https://cpl.thalesgroup.com/en-gb/encryption/hardware-security-modules/luna-7-network-hsm) units with quorum-capable operator administration and an independently protected [Luna Backup HSM 7](https://thalesdocs.com/gphsm/luna/7/docs/network/Content/admin_partition/backup_restore/b7/install.htm). An equivalent managed service is acceptable under the same isolation, residency, latency, restore and export controls. Require the exact module, client, supported mode and algorithm evidence against the [SDK mechanism list](https://thalesdocs.com/gphsm/luna/7/docs/network/Content/PDF_Network/SDK%20Reference.pdf). Demonstrate issuer-separated signing, CMAC, approved key diversification, secure wrapping to bureau and SAM, backup, restore and emergency rotation with no raw root in host memory. If a needed card-specific operation cannot stay protected, require a qualified issuer service or reject that product.

#### Optional identity hardware

Request [IDEMIA ID-One PIV 243 on Cosmo X](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details50PIVApp50.pdf) first, [Thales IDPrime PIV 4.1 FIDO2.1](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/cert-54-test-summary-npivp-thales-idprime-pivv4-1.pdf) second. Buy separate middleware and CIV administration rights only after the [VCI qualification](#28-piv-over-nfc-and-the-virtual-contact-interface). [NIST SD33](https://www.nist.gov/srd/nist-special-database-33) is a legacy interoperability reference. A [Cryptnox finished card](#13-combined-java-card-and-desfire-credentials) provides a coexistence comparison.

For [post-quantum work](#29-hardware-backed-post-quantum-signing), separate the USB token comparison from card procurement. Request exact [FT-JCOS](https://ftsafe.us/pages/post-quantum-cryptography) and [Javelin](https://www.jnet-secure.com/javelin-os) builds, development kits, simulator and middleware. Request a supported production equivalent to the [Cryptnox demonstration](https://cryptnox.com/post-quantum-cryptography-smart-card/). Require proofs for on-card ML-DSA generation, non-exportability, NFC signing and verification on the shipping configuration. Neither USB support nor demonstration firmware closes the procurement requirement.

### Supplier questionnaire

Obtain written answers for every offered order code. Mark each feature standard, configurable, licensed option, custom development, unsupported or unknown. Attach references to the precise manual revision and supplied samples. Disclose restricted interfaces under an appropriate agreement with engineering access. Never submit production secrets with a tender.

| Area | Required answer and supporting evidence |
| --- | --- |
| Provenance | Name manufacturer, converter, bureau, approved subcontractors, origin, distribution chain, authenticity evidence, lot trace, minimum shelf life and change notices. How are samples linked to the production mask? |
| Order tuple | Identify chip, mask and hardware revision, OS, SEMS build, patch level, Java and GP APIs, ROM, soft masks, preloads, post-issuance rights, module, inlay, interface settings and packaging. List every allowed substitution. |
| Physical | Supply ID-1 drawing, material and thickness tolerances, print and laminate limits, antenna no-punch zone, aging, bend, heat, moisture, ESD and RF tests. Include [ISO/IEC 7810](https://www.iso.org/standard/70483.html) and [10373-6:2025](https://www.iso.org/standard/83862.html?browse=tc) reports on finished cards. |
| Commercial and licensing | Quote 1, 10, 100, 1,000, 10,000, 50,000 and 100,000. Show minimum orders, annual commitments, sample premium, actual lead time, price validity, currency, taxes, Incoterms, tooling, masks, SDK, applet licences, recurring royalties, support, replacements and non-recurring engineering. Itemize [cost categories](#36-cost-model). |
| Loading and control | Who owns ISD, SSDs, delegated management, application keys, MIFARE PICC, DAM and update authority? Supply the role matrix, default-to-production transition, S16 options, verification and load services, registry permissions and evidence of independent lifecycle operations. Can the supplier retain or regain access? |
| Application management channel | Prove multiple authenticated APDUs, full-size protected fragments and responses in the same applet-directed SCP03 session on the proposed build and SSD. [Cryptnox reports a single application APDU limit](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) on its particular JCOP 4.5 configuration. A successful GP load test alone cannot establish PassBook personalization support. |
| Memory | Report free bytes after each selected option and after the proposed combined load. Give persistent/transient pools, largest array, transaction buffer with metadata, key limits, APDU limits, wear leveling, hot-object endurance, retention and worst-case memory use through upgrade. |
| Java cryptography | Which providers, exports and vetted libraries implement all [required suites](#08-card-platforms-and-procurement-baseline)? Prove fresh on-card P-256 ephemeral generation, ECDH, HMAC-SHA256, HKDF, AES-128-GCM and tag handling for [RFC 9180 Appendix A.3](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3). Give timings and energy limits over both interfaces. |
| DESFire | Specify native IC or exact licensed implementation, generation, capacity including overhead, Classic compatibility controls, random ID and key lookup, EV2 secure messaging, key sets, transaction MAC, timer, proximity option, delegated creation, delete authority, approved SAM and library licence. |
| Combined routing | Which interface exposes which environment at reset? Document first frame, default application, OS preselection, ISO DF routing, explicit engine selection, native and wrapped modes, Le, failed SELECT, logical channels, field reset and cross-selection. Identify any Java API and its access policy, memory partitioning, failure isolation and certification. |
| Reader SDK | List VID/PID, board revision, firmware, update support window, PC/SC, BLE protocols, maximum frames, timeout controls, device authentication, SAM resets and simultaneous channels. Price SDK distribution and field update rights by OS. |
| Identity options | Give PIV applet, version, certificate profile and enrollment rights, VCI and pairing settings, 9C contactless policy, middleware, FIDO metadata and licences. Separate signed on-device evidence for final ML-DSA versions and transport from historical trials. |
| Assurance | Provide exact CC, CMVP, PIV, FIDO or payment reports and maintenance status. What changes after an extra CAP, antenna change or new OS? Confirm sites, data retention, incident reporting, independent review, vulnerability support, recall and end-of-life terms. |
| Exit | Can the issuer change bureaus, move protected keys under quorum, reclaim unused stock, continue verification and reissue customers without vendor cooperation? Supply supported export formats, deletion certificates and a termination plan. |

For sponsored bank credentials require the issuer and payment brands to establish scope of [PCI card production logical](https://www.pcisecuritystandards.org/standards/card-production-and-provisioning-logical/) and [physical controls](https://www.pcisecuritystandards.org/standards/card-production-and-provisioning-physical/). Do not assume that an ordinary card bureau has that approval.

### Evidence before a production order

| Gate | Proposed population | Pass condition |
| --- | --- | --- |
| A. Bench feasibility | Two independent readers and shared development pool | Characterize each available host, firmware and initial route. Confirm stock identity and limitations. A passing retail sample permits engineering procurement only. |
| B. Engineering samples | Ten factory-configured cards per intended SKU, two independent readers per critical deployment class and separate test keys | Compare each build and entitlement to signed order tuple. Reserve samples for baseline, interruption, recovery, upgrade and destructive tests. Every mandatory capability must pass on exact hardware. |
| C. Pilot lot | 100 production-equivalent units per approved build across at least two traceable lots, where available | Require bureau manifests, physical measurements and witnessed security and site tests. Run full functional coverage across supported combinations. Block release on any wrong identity, unauthorized action, lost financial evidence or silent fallback. |
| D. Volume | Every unit for inventory, chip read-back, personalization proof, print match and initial lifecycle state. Independent lot sampling for destructive and RF tests. | Reconcile issued, quarantined, rejected, spare and destroyed counts to received stock. Require signed QA disposition, agreed lot acceptance plan, yield, field replacement and change controls. |

The pilot detects integration faults. Even zero observed failures in 100 independent trials would only bound a constant failure probability to roughly 3% at one-sided 95% confidence. Correlated failures by lot reduce confidence further. Set reliability sampling from the service target and supplier quality agreement before purchasing a release lot.

#### Witness tests and stop conditions

1. **Inventory and custody.** Reconcile serials against a signed manifest in a controlled fixture. A substituted chip, unexpected application, duplicate association, altered print, unresolved step or mismatched component goes into quarantine. Demonstrate independent deletion of personalization files, print residuals and rejected credentials.
2. **Technology proof.** Verify Basic UID behavior with the existing path. Commission a genuine test 424, verify fresh dynamic reads, then reject stale evidence. On Java prove install, locked-down issuance, scoped updates, removal, management rotation and private presentation. On EV3 prove each application, secure file operation, transaction receipt and interrupted write recovery. Test the combined card after each environment is full and after changing either one.
3. **Measurements.** Fill the [largest supported Java layout](#10-programmable-card-specification), reserve its upgrade headroom and run protected operations concurrently with the required transient and commit buffers available. Check DESFire free space and all [file operations](#12-standalone-mifare-desfire) separately. Measure field loss at every durable transition, protected command time, sustained lane throughput and aged-card performance against [performance targets](#37-performance-endurance-and-operating-capacity). No private RF release without working HPKE on the shipping build.
4. **Authority.** Exercise clocks, stale policy, venue failover, disconnected readers, stolen-reader revocation, journal replay, interrupted allocation return and loss of a successful debit response. Exactly one monetary effect is acceptable. Ambiguous outcomes remain pending. Demonstrate no common spendable authority across Java, DESFire and cloud.
5. **Optional features.** Prove actual fresh 9C signatures over NFC after VCI pairing and PIN, with negative tests after RF removal, on every advertised client. For ML-DSA verify independent signatures over the exact message with maximum-size transport, offline restart and weak-field tests. Omit unqualified capabilities from the order and product.
6. **Release.** Record redacted traces, signed test fixtures, firmware hashes, measurement distributions and exceptions by lot. Require the issuer, security reviewer and relevant controller, transit or payment partner to approve their part of the [conformance plan](#38-conformance-and-acceptance). Any unapproved silicon, OS, antenna, CAP, key-service, SDK or firmware change blocks affected shipments pending requalification.

---

## 36. Cost model

**Budget USD 533 for the two-bench development setup** if the existing ACR1555U, iPhone, Android phone, cables and two compatible computers are available. One developer can start at **USD 310**. These are incremental equipment subtotals. No defensible all-in production startup price is available without the [supplier responses](#35-procurement-and-product-acceptance). Keep unquoted items open in the budget.

Public listings reviewed **26 December 2026 UTC**. No order, reservation or supplier confirmation. USD unless marked. For comparison, use an editable **1 EUR = 1.10 USD** planning assumption, independent of the exchange rate on purchase day. Round line totals to cents after multiplication. Exclude freight, duties, taxes and discounts unless included in the displayed price. A listing, an orderable configuration and a qualified production product require separate evidence.

The companion `cost-model.xlsx` has editable FX, observed rate and lot inputs, ten equipment scenarios, quantity comparisons, supplier questions and an unpriced funding model. Blue cells accept input. An incomplete production model displays **Open**. Its initial 1,000 issues, 5% spare stock, 98% yield and three months of operating reserve are planning assumptions. The volume calculation takes the higher of minimum order and rounded-up stock need. Labor and exchange-rate assumptions are independent of supplier quotes.

### Card comparisons

Values are **USD per unit × quantity = batch total**, before secure provisioning. “Repeat” means purchasing the stated package several times at its posted price, an arithmetic scenario only. A dash means request a quote. A programmed PassBook TrueTag includes additional work beyond a blank NTAG 424 DNA.

| Stock and source | 1 | 10 | 100 |
| --- | ---: | ---: | ---: |
| Basic, [ABC RFID NTAG213](https://www.abcrfid.com/product/ntag213-13-56mhz-blank-tap-nfc-card/) for one, [GoToTags 8QYX4QLEZU](https://store.gototags.com/nfc-pvc-card-ntag213/) thereafter | 0.32 | 0.30 × 10 = 3 | 0.29 × 100 = 29 |
| NTAG 424 DNA, [ID Cards Direct CR-NT424-PV](https://www.idcardsdirect.com/collections/id-cards-smart-cards-nfc-cards/products/ntag-424-dna-rfid-nfc-blank-white-iso-pvc-card) for one, [GoToTags 3E89WNJZVY](https://store.gototags.com/nfc-pvc-card-ntag-424-dna/) thereafter | 2.45¹ | 0.80 × 10 = 8 | 0.77 × 100 = 77 |
| [ABC RFID ABC004035 DESFire EV3 8K](https://www.abcrfid.com/product/13-56mhz-mifare-desfire-ev3-8k-blank-smart-rfid-nfc-card/) | 2.40 | 2.40 × 10 = 24 | Repeat 10-packs, 240 |
| [Standalone EV3 16K](https://www.rfidcard.com/product/rfid-pvc-card-nxp-mifare-desfire-ev3-16k/) | — | — | — |
| [J3R452.DI, Hitools Access](https://www.hitools-access.com/badge-combi-2-a-3-puces--5183/nxp-j3r452-di-124255.html), base listing, ex tax | 126.50 | 104.50 × 10 = 1,045 | 71.50 × 100 = 7,150 |
| [J3R452 EV3C, Dangerous Things](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=EV3C), development | 35 | Repeat singles, 350 | Repeat singles, 3,500 |
| [Printed NTAG213, GoToTags ZNRK4A6SDP](https://store.gototags.com/printed-pvc-nfc-card-ntag213-nfc-tag/), complete card | 21.99 | 7.95 × 10 = 79.50 | 2 × 100 = 200 |

¹ The single 424 listing gives inconsistent availability messages. Confirm before use. Use the ten-card listings for the lab.

| Stock | 1,000 | 10,000 | Other observed quantities |
| --- | ---: | ---: | --- |
| Basic, GoToTags | 0.27 × 1,000 = 270 | 0.23 × 10,000 = 2,300 | 50,000 at 0.20 = 10,000 |
| NTAG 424 DNA, GoToTags | 0.62 × 1,000 = 620 | — | No displayed higher price |
| [NTAG 424 DNA, Universal Smart Cards](https://www.usmartcards.com/ntag-424-dna-iso-card-with-white-gloss-finish)² | 0.60 × 1,000 = 600 | 0.53 × 10,000 = 5,300 | 5,000 at 0.52 and 25,000 at 0.47 = 11,750 for the latter |
| ABC EV3 8K | 1.80 × 1,000 = 1,800 | Repeat 1,000-packs, 18,000 | 200 at 2.00, 600 at 1.90 |
| [RFID.it 0501600830 EV3 16K](https://rfid.it/en/rfid-iso-cards-hf/1698-nfc-cards-in-pvc-mifare-desfire-ev3-16k.html)³ | Below minimum | Repeat 2,000 lots, 23,100 | Minimum 2,000 at €2.10 = €4,200 or USD 4,620 |
| Hitools J3R452.DI | — | — | 50 at €75 each, 500 at €50 each (USD 27,500 per 500) |
| Combined PassBook profile | — | — | Quote all sizes, both 8 and 16 KiB |
| Printed NTAG213 | 1.05 × 1,000 = 1,050 | 0.55 × 10,000 = 5,500 | 2,500 at 0.85 and 5,000 at 0.65 |

² Reconfirm before comparison. The US listing for C-ND424-PAF describes Type 4, also lists Type 2 in its specifications and shows an increase at 10,000. [NXP specifies Type 4](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf). Reject unrelated substitute chips.

³ Indexed catalog indication, corroborated by the [category listing](https://rfid.it/en/397-nxp-mifare-desfire). Confirm tax status, actual module and availability. The minimum and expected dispatch window of two to eight weeks exclude this lot from the bench.

The Hitools tiers at 1/10/50/100/500 are €115/95/75/65/50. MIFARE is optional. No price for that option, operating rights, exact free memory, S16 or a licensed application is inferred. Retail developer cards with supplier preloads are a different SKU. For a finished combined comparison, [Cryptnox EV3 16K](https://shop.cryptnox.com/product/cryptnox-fido2-piv-smart-card-mifare-ev3-16k-white-pvc/) lists €35.71 (39.28) or [€577.31 per 25](https://shop.cryptnox.com/product/cryptnox-fido2-piv-smart-card-mifare-ev3-16k-white-pvc-pack-of-25/) (635.04 per pack, about 25.40 per card). Retail credentials do not supply PassBook installation rights.

### Chip, body, print and encoding

[NXP's budgetary price](https://www.nxp.com/support/sample-and-buy/pricing-and-availability%3AWTOBUY_PRICEAVAIL) is a suggested unit price at a reference volume. The indexed part pages show higher minimum order quantities. These prices belong in a manufacturer's cost comparison only. Never add them to a finished card price.

| NXP component | Indexed USD rate | Listed minimum | Difference from finished stock |
| --- | --- | ---: | --- |
| [NT2H1311G0DUDV](https://www.nxp.com/part/NT2H1311G0DUD) | 0.08 at 1,000 | 79,000 | NTAG213 wafer product |
| [MF3D8300DA4/00J](https://www.nxp.com/part/MF3D8300DA4) | 1.18 at 5,000 | 17,500 | EV3 8 kB module, MOA4, 17 pF |
| [MF3DH9300DA8/01J](https://www.nxp.com/part/MF3DH9300DA8) | 0.50 at 5,000 | 30,000 | EV3 16 kB alternate, MOA8, 70 pF. Reconfirm unusually low indication before budgeting. |

The 16 kB alternate requires a different inlay from the [reference module](#08-card-platforms-and-procurement-baseline). Request separate component pricing for NTAG 424, the selected EV3, P71D600, OS and licensed options. The converter's antenna, bonding, inlay, body, overlays, module attachment, quality control and yield losses remain unpriced.

- At 1,000, the listed one-side printed Basic batch exceeds the blank batch by 780. At 10,000 the difference is 3,200. The manufacturer's print charge cannot be isolated from these product price differences. Variable artwork, back printing and secure stock controls are separate.
- [GoToTags VDE9D6B8JK](https://store.gototags.com/nfc-tag-encoding-service/) lists ordinary NDEF encoding at 0.19 each at 100, 0.06 at 1,000, 0.05 at 50,000, 0.04 at 100,000. UID-only Basic needs no NDEF write. No SUN key injection, Java loading or DESFire personalization is priced by this service.

### Incremental equipment

The two benches share a 34-card development pool. For a single bench use the existing ACR1555U over USB. Add the ACR1552U for two simultaneous RF sessions. Two full-size contact readers allow a separate SAM path per host. Disconnect the test SAM before using its contact reader for Java Card or PIV. A simultaneous contact card and external full-size SAM on one host requires another slot.

| Line | One bench | Two benches | What the price buys |
| --- | ---: | ---: | --- |
| NTAG213, NTAG 424 DNA, EV3 8K | 3 + 8 + 24 | 35 | Ten of each, from the first table |
| [J3R452 Plus](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=MIFARE+Plus) | 2 × 25 | 50 | Java development only. [Plain J3R452](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=None) also listed at 25, sold out at review. |
| J3R452 EV3C | 2 × 35 | 70 | Routing experiment, Classic mapping enabled. Full production layout may not fit. |
| **Card subtotal** | **155** | **155** | Matched plain and combined engineering samples require a quote. |
| [ACR39U-UF](https://store.acs.com.hk/products/422/acr39u-uf-smart-card-reader/application/) | 27 | 2 × 27 | USB-C contact |
| [SAMAV3-CLRC663](https://www.nxp.com/design/design-center/development-boards-and-designs/MIFSAMAV3-DEV-KIT) | 128 | 2 × 128 | One SAM card per kit. Two included EV3 cards of unspecified capacity per kit are extra. |
| [ACR1552U](https://store.acs.com.hk/products/575/acr1552u-usb-nfc-reader-iv/smart-card-readers/) | 0 | 68 | Second USB RF reader |
| Phones, computers, [owned ACR1555U](https://store.acs.com.hk/products/622/acr1555u-secure-bluetooth%25C2%25AE-nfc-reader/smart-card-readers/) | 0 | 0 | Assumed existing. A replacement ACR1555U lists at 74. |
| **Total** | **310** | **533** | No production keys or customer data |

Bench figures assume PC/SC access to the separate lab SAM. An embedded host, engineering kits for other platforms, cables beyond those available and a hardware-in-the-loop fault fixture require separate budgets.

| Optional purchases | USD | Scope |
| --- | ---: | --- |
| [NIST SD33 v2](https://www.nist.gov/srd/nist-special-database-33), Cryptnox single, [FEITIAN K40](https://www.datawaysecurity.com/pki/152-feitian-epass2003-pqc.html) | 800 + 39.28 + 102.30 = **941.58** | 16 legacy PIV test cards, combined reference and USB-C PQ token. €93 including VAT at reseller. [FEITIAN's USD 99 listing](https://www.ftsafe.com/store/product/epass2003-pqc-support/) lacked reliable stock. Two benches plus comparison set cost **1,474.58**. |
| [IDP SMART-21S kit 653311K](https://www.bhphotovideo.com/c/product/1648127-REG/idp_653311k_smart_21s_single_sided_id_card.html/specs) | 574.99 | Includes 100-print ribbon. Two benches plus print kit cost **1,107.99**. |
| [IDP 653313RK](https://catalog.idpprinters.com/view/635054475) | 86.28 MSRP | 100 color prints plus plain PVC. 0.8628 per print before rejects. Excludes chip cards. |
| [YubiHSM 2 v2.4](https://www.yubico.com/us/product/yubihsm-2-series/yubihsm-2/) | 650 indexed | Optional local API development only. Validate mechanisms independently. |
| [ACR39U USB-A](https://store.acs.com.hk/products/302/acr39u-/smart-card-reader/smart-card-readers/), [ACR3901U-S1 Bluetooth](https://store.acs.com.hk/products/392/acr3901u-s1-/-secure-bluetooth%C2%AE-contact-card-reader/smart-card-readers/) | 25 or 76 | Contact alternatives. An accessory integration is required for mobile Bluetooth. |
| [ACM1552U-Z2](https://store.acs.com.hk/products/587/acm1552u-z2-small-nfc-reader-module/application/), [SAM AV3](https://www.cardomatic.de/p/mifare-sam-av3) | 57 and 20.90 (€19 ex tax) | Separately priced module and SAM. Verify exact interface and form factor. No assumption that they plug into one another. |
| [Stripe Reader S700](https://stripe.com/terminal/s700) | 299 | Optional separate bank terminal in the US. Fees and account eligibility separate. |

### Production budget boundary

Two additional RF and contact desks start at 2 × (68 + 27) = **190** for readers alone. To plan staff time, an illustrative 90 seconds of handling at USD 36 per loaded hour adds 0.90 per issue or 900 per 1,000. Replace both assumptions with timed pilot observations. For a hosted HSM sensitivity check only, [AWS's us-east-1 example](https://aws.amazon.com/blogs/security/aws-kms-or-aws-cloudhsm-choose-the-right-key-management-solution/) at 1.60 per HSM-hour gives 2 × 730 hours × 1.60 = **2,336 per month** before hosts, network and operations. This example excludes the proposed on-premises HSM pair. Do not add both models unless both are required.

| Budget component | Calculation and evidence required |
| --- | --- |
| Initial fixed | HSMs and backup, issuance fixtures, readers, site controller and power, spare units, secure facility or bureau setup, key ceremony, printer or manufacturing setup. Quote installed cost. |
| Non-recurring engineering | OS build and licence minimums, CAP development or vendor integration, signing and personalization tools, mobile SDK terms, independent assessment, RF compliance, partner certification, legal review and training. Quote by configuration and change. |
| Each production batch | Greater of supplier minimum and units needed including spares and yield loss, times agreed delivered unit cost. Separate stock, printing, application licences, installation, key injection, chip and visual verification, freight, tax and rejects. Include each item once. |
| Per issue | Labor, packaging, delivery, customer support, expected replacement, recovery and destruction. Divide full batch cost by successful issues for realized unit cost. |
| Recurring | Annual licence and support floors, CA and timestamping, HSM support, monitoring, network, backup, hosting and Cloudflare consumption, controller maintenance, SIMs, payment and dispute charges, certification renewal. |

Startup funding is initial fixed cost plus engineering, first batch, first issuance labor and the chosen operating reserve. Record all unknowns as pending quotes. Set a production budget only after nomination of a supported configuration and reconciliation of bundled fees with each supplier.

---

## 37. Performance, endurance and operating capacity

**Acceptance targets and sizing assumptions.** All PassBook numbers below are proposed budgets or arithmetic examples. There are no measured PassBook card timings in this design. A purchasing contract should specify the agreed reader, firmware, antenna, OS, applet mix, key version, RF data rate, network profile and test population. Refuse a deployment class that cannot meet its target without lowering assurance.

### Targets

Time an armed reader from first stable field detection to its verified local decision or durable commit, excluding the person's approach. Measure launch, OS permission, orientation retries, confirmation and actuation separately and report user-perceived elapsed time too. Component targets overlap. Never add component percentiles and call the result a measured percentile.

| Stage or service | p95 target | p99 target | Scope and constraint |
| --- | ---: | ---: | --- |
| Detect and activate | 80 ms | 150 ms | Fixed reader, single supported card. Armed phone budget 200 / 400 ms. |
| Select first permitted application | 35 ms | 75 ms | One explicit route. Count failed probes separately. |
| Java proof after selection | 450 ms | 850 ms | Warm hardware-supported handle profile. Include HPKE and certificate verification. |
| Basic ID / local SUN verification | 50 / 120 ms | 100 / 250 ms | After activation. SUN assumes local protected verifier and no WAN. |
| DESFire authentication and short protected fact | 150 ms | 250 ms | Fixed terminal and local SAM |
| Local rule and deny-list evaluation | 20 ms | 50 ms | Warm signed index, no I/O to cloud |
| Local durable journal commit | 30 ms | 75 ms | Include flush under realistic concurrent load |
| Online eligibility and commit | 400 ms | 900 ms | From native submit through Worker and authoritative write, one client RTT, no PSP, no human choice |
| Staff mobile ordinary admission | 1.2 s | 2.0 s | Warm policy, one tap, no second negotiation. Use the [interaction deadlines](#14-one-scan-across-five-credential-profiles). |
| Fixed multi-gate admission | 600 ms | 1 s | Local decision and authorization. If Java fails, require faster qualified media or re-size lanes. |
| Door to controller output | 400 ms | 700 ms | Local short credential. Java deployment may require a separate attended 800 / 1,200 ms class. Measure mechanical opening separately. |
| Transit validator | 250 ms | 400 ms | Dedicated fast native travel profile, local tariff. No cloud, generic applet sweep or human chooser. |
| Prepaid debit | 900 ms | 1.6 s | Isolated purse, authenticated commit and durable receipt, after customer confirmation |
| Linked payment decision | 3 s | 8 s | PSP request to first authoritative answer or explicit pending, excluding interactive authentication. Track final resolution separately. |
| Personalization | 5 s | 10 s | Warm mobile update of one existing audience. Station target 60 / 120 s per fully commissioned Java card excluding print and cure. |
| Document signature | 1.5 s | 3 s | P-384 with SHA-384, verification complete after holder authorization, warm certificate. Measure an approved P-256 variant separately. Time VCI and certificate discovery separately. |
| ML-DSA-65 | 5 s | 10 s | Same conditions, [separate evaluation signer](#29-hardware-backed-post-quantum-signing) |
| Evidence sync | 1 s | 3 s | One 32-item signed batch to durable intake over 10 Mbit/s upstream, 50 ms RTT. Track time to posting and gaps independently. |
| Revocation propagation | 30 s | 60 s | Connected enrolled sites, measured to acknowledged enforcement. Apply stricter local entry policy if acknowledgments are absent. |

#### Radio and crypto budget

Count a command and its response as one exchange. Transport block splitting, driver commands, waiting time extensions, ISO status chaining and selection performed by the OS add costs. Do not count a cryptographic algorithm name as a speed guarantee.

| Path | Expected exchanges and bytes | Cost center to instrument |
| --- | --- | --- |
| Basic | UID may arrive with activation, or one reader-specific UID operation. 4, 7, 8 or 10 bytes before normalization. | RF acquisition, PC/SC and local lookup |
| TrueTag | Roughly 4–7 Type 4 select and read commands, depending on CC and NLEN handling. Budget 256 B NDEF plus overhead. | One dynamic read, verifier decryption, key derivation, MAC and high-water claim. No redundant NDEF scan. |
| Java handle | SELECT + BEGIN + 4 OPEN + 3 NEXT = 9. Synthetic 670 B input and 703 B sealed reply, plus fixed APDU overhead. | On card verify permit and signed request, generate ephemeral material, sign presentation and seal to reader. On host verify issuer and proof and open HPKE. |
| Java with two rights | 691 B OPEN and 726 B sealed response take 9 exchanges. A sealed 237 B RIGHTS query and 720 B reply add 2 commands and 3 NEXT calls, 14 exchanges total. A local index lookup or chooser may require a retap. | Authenticate grant set, verify signed rights and policy completeness. Use preselected products for speed. |
| Java purse | Example 782–829 B state response, usually 10 exchanges through OPEN. Allow another 2–3 mutation fragments and 1 additional receipt read, roughly 13–14 total. | Additional HPKE open, instruction verification, persistent commit, receipt signing, seal, host verification and durable write |
| DESFire | Estimate 7–10 for selection, discovery authentication, seed, role reauthentication and fact reads. Add roughly 5–9 for value, journal, reader binding and commit. | SAM round trips and terminal mode, AES secure messaging and write time. Profile a second selection explicitly. |
| Dual | Selected component budget plus zero or one qualified engine select | RF reset and reacquisition count as a second presentation |
| PIV | Plan 3–6 warm logical exchanges for selection, PIN and operation, plus secure messaging, pairing and GET RESPONSE as required. A 2 KiB certificate adds at least 9 chunks at 240 B. | Middleware, PIN, pairing and session renewal, device signing, certificate and trust validation |
| Commissioning | A 36 KiB load at 192 usable B per block would require 192 blocks before administration. Actual GP payload and APDU counts vary. | HSM transport, GP encryption and receipts, EEPROM and verification. Prefer a local contact path. |

At 106 kbit/s, 1,373 payload bytes alone take at least 103.6 ms. At 424 kbit/s the bound is 25.9 ms. For the 2,374 bytes in the example with two rights the bounds rise to approximately 179.2 and 44.8 ms. Include framing and direction changes. A 40 ms host round trip for each of nine commands adds 360 ms before computation. Keep normal proof and SAM processing local. Do not depend on a WAN relay per exchange at doors. For the 450 ms Java stage reserve roughly 150 ms for link and framing on the qualified route, 200 ms for on-card operations and 100 ms for host cryptography and OS scheduling. If measurements exceed the split, review the route, hardware and target. Keep the assurance requirement intact.

Synthetic size checks use the exact deterministic CBOR field widths in [card formats](#11-card-data-formats-and-interoperability-vectors). The second case uses a six-byte AID, maximal u32 version fields and a u16 action. Two 16-byte right IDs appear only in the sealed query. The 720-byte response includes a 216-byte signed selection and two 202-byte grants with full u32 counts. The maximal two-right receipt example occupies 114 bytes of the 124-byte payload allowance. These check encoding fit only. Measure actual stack, transaction storage, card key objects, power and radio time on a fully occupied [production layout](#10-programmable-card-specification).

### Capacity and synchronization

Planning cases below use decimal storage unless marked KiB/MiB. Include physical queueing, staff, scanner placement and venue evacuation capacity in a separate site assessment.

- **Lanes.** 20,000 people arriving over 30 minutes require 11.1 passages/s on average. Design for twice the arrival rate. With an observed-in-pilot requirement of at most 2 seconds average between passages and 70% utilization, each lane serves 0.35/s. Provision at least 64 lanes plus spares or adjust the entry window. At 35 people/minute per transit lane, a 250 ms radio operation can fit within a 1.71 s human interval, subject to actual retries and barriers.
- **Concurrency.** Stress one event with 100 staffed devices, each submitting 0.5 decisions/s, and 2,000 simultaneously connected spectator sessions with a 30 s average view interval. That is 50 decision writes/s and about 67 reads/s before refreshes. Sweep 2–4× bursts, one hot seat, contested last capacity and 10 venues simultaneously. Separate live admission traffic from operator displays and backlog uploads. A 20 ms serialized database operation saturates a single thread at a theoretical 50/s before other work. Measure the whole grant. Use site authority or tenant/venue partitioning before saturation. A financial transaction must never be split across posting stores just for throughput.
- **Network budget.** Pre-arm purpose and policy locally. For ordinary entry aim at one client request to present and commit, with one further call for choices or confirmation. Budget 100 ms network RTT, 60 ms verification, 180 ms primary database work and 60 ms dispatch for the 400 ms service budget. Measure internal Worker-to-DB statements and latency separately. A ten-way choice or incomplete page may return pending. Ordinary dedicated validators use zero WAN round trips. Linked collection needs at least an authenticated order, approval and provider exchange plus asynchronous reconciliation.
- **Reader disk.** 50,000 eligible aliases at a planning 192 B each occupy 9.6 MB before indexes, twice that during bundle change. At 25,000 decisions/day, 2 KiB per envelope and three days of retained backlog need 153.6 MB. With 2× allowance for indexes, local journal and checkpoint, plus two snapshots, budget at least 326.4 MB. Reserve 512 MiB per heavy installation and qualify worst-case 8 KiB evidence separately. Reject new offline mutations at insufficient reserved space, irrespective of list length. Disk capacity never extends the freshness limit.
- **Upload.** 25,000 × 2,048 B is 51.2 MB raw, about 68.3 MB base64 before JSON. At 32 per batch this needs at least 782 requests. At 10 Mbit/s upstream the raw network lower bound including base64 is about 55 s. At 100 ms serialized round-trip overhead per request add 78.2 s. Target less than 5 minutes to durable ingestion on that link, with live decisions retaining priority. Parallelize independent streams only. Verify receipt ordering separately from bandwidth. A fleet of 100 such readers sends roughly 6.83 GB per day before retries. Budget CPU for 2.5 million proofs and indexes per day. Never use one Worker heap for an entire import.
- **Persistence.** At an assumed 1.5 KiB of hot transaction, receipt index and secondary index data per action, 100,000/day adds 153.6 MB/day and 4.608 GB in 30 days. One million/day adds 1.536 GB/day before existing data. At that rate even an otherwise empty [10 GB D1 database](https://developers.cloudflare.com/d1/platform/limits/) has under seven days of capacity. Measure actual bytes with representative documents, trigger effects and indexes. Track growth by tenant and authority. Alert by 60% provisioned capacity, require an executed retention/partition plan by 75%, block new high-volume onboarding at 85%. Keep long-lived ledger lines and evidence out of the shared hot scan store.
- **Issuance.** A nominal one-minute station cycle gives 60 cards/hour before human work. At 70% effective utilization that is 42/hour. Ten thousand cards require about 239 station hours, excluding printing, quality failures and key ceremonies. Choose a bureau or parallel fixtures based on the delivery date.

### Endurance and power

| Carrier | Basis and release rule |
| --- | --- |
| Basic | UID-only has no PassBook write per scan. Test identifier stability, antenna and laminate wear. |
| TrueTag | [NTAG 424 DNA §§2 and 5](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) states 200,000 minimum writes per cell under specified conditions. Dynamic reads consume counter space. Obtain counter-specific endurance and actual increments for NDEF probes, aborted reads and enrollment. Never equate 24-bit counter range to guaranteed write life. |
| DESFire EV3 | [NXP §6](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf) lists minimum 200,000 and typical 1,000,000 cycles at 25°C. Include TMAC, value, head, backup and clearing costs. Obtain effective cycles per committed operation and environmental derating. |
| Java and dual | Require vendor guarantees for the exact NVM technology and licensed application, including VM transaction log, retry protection, counters, directory and wear leveling. No NVM update by the PassBook app on a simple proof. Verify whether the OS itself performs writes. A combined controller's temperature and power budget apply under both workloads. |

Example worst-case design load, 20 mutable operations per day for five years gives 36,500 operations, plus acknowledgements, updates and fault recovery. At three physical writes to the same cell per operation that would consume 109,500 cycles. Require at least 2× headroom against guaranteed **derated** endurance after all overhead, which this example would not meet at 200,000 cycles. Reduce writes, distribute hot state, change product or shorten service life. A validator stress case of 100 daily mutations for five years gives 182,500 logical mutations before amplification. Do not advertise a lifetime from the typical value. Measure minimum and maximum field, reader battery state, antenna offsets, coupling through the issued body, thermal extremes and phone power-management interruptions.

Test at least 10,000 interactions per important reader/profile combination after feasibility, across lots, users and orientations. Report p50/p95/p99, worst case, first-hold success, guided retaps, user dwell, power loss and abandoned attempts with confidence intervals. Require at least 99.5% first-hold success for supported ordinary staffed paths and 99.9% for a qualified fixed lane within the agreed presentation envelope. Record failures in the denominator. No acceptable rate of duplicate monetary posting, silent downgrade, unauthorized grant or cross-tenant evidence release. See [conformance](#38-conformance-and-acceptance).

---

## 38. Conformance and acceptance

**Release rule.** Certify a configuration, including the card order code and mask, personalized options, applet hashes, transport, firmware, driver, OS build, verifier policy and service. Unsupported combinations must fail with the specified user outcome. No hardware, licensed application, processor or operating authority has been qualified by this design.

### Fixtures and test boundaries

| Suite | Where | What passes |
| --- | --- | --- |
| S — software | Pure decoders, synthetic card transcripts, model-based tests, mocked processor, Worker tests with migrated D1, web and native bridge fixtures | Deterministic bytes, authorization, all legal state transitions, errors and conserved quantities. No network in unit tests. |
| I — integration | Two venue processes and one owning service on separate stores, durable device storage, disconnected clocks, controlled processor test account and test PKI | Recorded crash points, durable results, idempotent recovery and reconciliation at each boundary. No real charges, live PII or production keys. |
| H — hardware | Real provisioned test cards from recorded lots, phones, PC/SC, SAMs, test lock, actuator sensor and reader power control | Trace selected application and observed state through activation, field removal, power failures and recovery. Repeat the same logical fixtures from S. |
| V — external assurance | Supplier, licensed SDK, scheme, controller provider, identity partner, specialist assessor or authorized test lab | Evidence for that exact version, operating procedure and jurisdiction. A simulation or a passing transceive is insufficient. |

Use separate synthetic organizations A–D from [selection](#07-select-a-right-before-executing-an-action), duplicate local IDs across organizations, live and test modes, Alice as account owner, Bob as recipient, one unclaimed guest, two linked devices, a second unlinked carrier, two clerks and a revoked installation. Distinguish account, holder, staff badge, passage and attendee. Record the expected subject, selected application and right, proof level, writer, generation, independent approval, pre/post state, receipt, number of door pulses and audit code for each case. Use injected clocks and IDs. Never retain test signing keys in traces.

Preserve the source fixtures under `src/worker/modules/nfc/{sun,tags-sun,tag-keying-torn}.test.ts`, `ntag424/sim/{an12196-conformance,tear,verify-tap}.test.ts`, `src/web/scan/offline/{offline,seal,wipe}.test.ts`, `src/web/scan/platform/reader-runtime.test.ts` and `tools/check-reader-vectors.ts`. Extend beside the owning code. Exercise the same policy vectors in the Worker, native verifier and venue. Freeze JSON fixtures, canonical CBOR, signature verification inputs and expected dispositions. Compare independent encoders. Pin the [synthetic protocol bytes](#11-card-data-formats-and-interoperability-vectors), [Java sequences](#10-programmable-card-specification) and [native file offsets](#12-standalone-mifare-desfire). A test report must identify the card, firmware and standards revision to which it applies.

### Presentation, identity and domain boundaries

| Case and suite | Expected result |
| --- | --- |
| S/H · Supported Basic UID lengths, leading zero, byte order, NDEF absent or empty, stable and changing IDs | Exactly the existing normalization or an explicit unsupported result. A rotating ID cannot be enrolled as a stable identifier. No secure classification. |
| S/H · TrueTag valid reads with a counter gap, equal counter, lower counter, corrupt dynamic field, absent keyset, static signed bytes alone | Only a verified newer message may claim freshness in that verifier's scope. A stale race has one winner. No downgrade, second parse as a code or binding side effect. |
| S/H · Existing tag to pass, user assignment, four active associations, fifth association, undo, return, different tenant and mode | Legacy caps and authorization remain. A user binding can reach an unlimited number of eligible passes by scoped pagination. No cross-tenant discovery. |
| S/H · Barcode, QR, Apple/Google Wallet codes, permitted VAS and scanner PIN | Existing supported paths keep behavior, diagnostic classification and authority. No new promise that every client decodes VAS. An ordinary scan cannot discover a certificate or generate a charge. |
| S/I · Index position 5, 9, 33, 257 and 1,024, including paid before free and a stale index | Match the specified beneficiary including the fifth and ninth eligible choice. No spend on a partial list, stale cursor, unproved absence of included coverage or an expired quote. |
| S/I · Two identical tickets, two reserved seats, two devices, door bounce, late guest | Repeated intent returns one result. Different seat requires consent. Two admissions require two effects. Atomic group failure consumes neither seat. Per-ticket refund and re-entry histories remain separate. |
| S/I · Legacy QR already admitted locally, list expired, queue pending, delegation requested, late upload | Hold the unit until all earlier decisions reconcile. Expiry alone cannot make it available. A late conflict is an incident. |
| S/I · Old client passes a paid `passId` after a new included membership appears in row 9 | Recompute with current revision and full coverage. No implicit debit. Omit oversize legacy count and pass lists. |
| S/I · Race with event closure, scanner unpair, staff sign-out, mode change, role loss, template edit, pass removal, transfer, binding rotation or last capacity slot | A stale selection cannot commit. At most one winner for the last unit. Audit the reason without disclosing the losing person's identity. |
| S/I · A staff door, B guest, C trip, D experience and one age check | Each verifier sees its authorized audience only. No personal name, date of birth or global carrier handle in an age-threshold result. B suspension leaves A, C, D and the personal key unchanged. |
| S/I/H · Lost carrier, new card, renewed certificate, returned loan and ownership change | New keys and generations. Old authority expires or is denied, unresolved rights stay reserved. Prior owner's history and signing PIN never move. No release of blank stock until authenticated reset evidence. |
| S/I · Legacy offline list, raw NFC, roster too large, rule, zone or value setup | Existing compatible code list only. Raw tag still yields `TAG_OFFLINE` without new authority. No silent offline value change. Old queued evidence uses its original verifier and disposition format. |

### Transport and provisioning

Run the five profiles through each proposed transport for which a capability is claimed. Also test a profile that the transport does not support. Use the oldest and newest supported builds and a firmware below the minimum. For the two combined environments capture the first selection visible to the host, explicit reselection, order reversal, field reset and independence of state.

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

### Faults and the expected durable state

For every mutating operation interrupt immediately before and after intent persistence, RF command, internal card commit, receipt persistence, customer display, actuation, upload, posting and each acknowledgement. Repeat from another authorized device where supported. Verify evidence after restart before issuing a new command. These are proposed functional tests with synthetic credentials under issuer control.

| Case and suite | Expected result |
| --- | --- |
| S/I/H · Cold start with valid protected state, restart with lost clock, restored snapshot, missing journal or full disk | Resume only an authenticated complete state. No new authority after rollback or uncertain time. Preserve recoverable receipts. A freshly installed client requires online commissioning. |
| S/I · Unknown writer after timeout, Wi-Fi partition, standby without quorum, return of WAN before delegation closes | No automatic failover to cloud or an independent terminal. Continue only within a provable exclusive allocation, a nonexclusive grant or a documented risk policy. |
| S/H · Interrupted installation across revisions 40–43, new issuer trust, slot reuse or replay of a prior management step | Only the commissioned target and pinned role can advance. One revision per persisted step. READ JOB leaves it unchanged. Replaying the same accepted operation cannot install another key or create a second balance. |
| S/I/H · Frozen right inventory of 0, 1, 16, 17, 32 and 48 records. ACK between pages. | Verify one immutable digest, sorted pairs, complete page count and verified final amounts. Stop release on a missing page, changed count, incompatible freeze or unsigned report. |
| S/I/H · Interrupted purse load, old delayed command, delivery proof lost | Keep funds reserved. Release only on proved non-delivery or protected cancellation with advanced generation. A previously issued activation cannot revive a cancelled allocation. |
| S/I/H · Lost response after debit, crash before approval, same reader or different reader | Recover original transaction under a fresh authorized session. One balance decrement, one receipt and at most one delivery. Absent proof keeps the operation pending. No fallback tender. |
| S/I/H · Two disconnected tills sharing the same card | [Worked amounts](#24-stored-value-allocations-and-settlement) give 1,750 cents after A. A new 2,000 request fails. In the alternative 1,000 sale, B leaves 750, uploads counter 2 first and cannot cause posting across gap 1. |
| S/I · Phone, Java, native and online requests against the same funds | The same 3,000 reserve cannot be acquired twice. Spendable online is 2,000 at activation. The dual card's other component and the phone cannot debit that slice. |
| S/I · Receipt repeated, mismatched digest, skipped number, stale device, lost ACK, old authority closed | Same digest returns durable disposition. Conflicts isolate the stream. A gap holds settlement. Intake accepts evidence for review without reauthorizing an old device. |
| S/H · Disconnected later tap after prior upload | An authorized station wraps an authentic issuer checkpoint for the fresh card session. Clear only a proved contiguous prefix. Old session wrapper or wrong generation makes no change. |
| S/I · Lost reader with outstanding rights or missing card after refund | Revoke new grants. Reserve the unknown tail. Replacement starts with a new generation and no reassigned unproved amount. Adjudicate late receipts under their original authority. |
| S/I · Processor timeout, authentication required, decline, withdrawn agreement, duplicate webhook or out-of-order refund | No inferred bank approval. Poll the same payment on the same account. Authenticate when required. No automatic second source. One refund cap per original payment. Unrelated merchandise never issues a ticket. |
| S/I/V · Deferred obligation above limit, revoked agreement discovered later, failed collection or disputed payout | Refuse excessive risk. No automatic debit on a new method. Record merchant exposure and notice. Reconcile debt, reversal and dispute separately. Repeated settlement cuts claim each payable once. |
| S/I · Worker replay, queue redelivery, dead letter, site delta out of order, provider success before local commit | Replay durable messages by original key. Restore complete signed snapshot on a delta gap. Reconcile provider success exactly once without dropping or re-creating the obligation. |
| S/I/H · Two gates at capacity, two isolated doors, rejected seat, sensor jam, accessible exit and controller failure | Conserve assigned capacity and stock, preserve actual passage separately. No universal occupancy claim in isolation. Validate emergency behavior with the property authority. |
| S/I/H/V · Distance tap-out before tap-in upload, missing exit, concession expiry, transfer across operators, inspection | Preserve both observations, reconstruct within the specified ordering policy, allow a correction and avoid duplicate charges. Inspection never starts or closes a trip. |

### Personal operations and release evidence

- **S/H/V.** Cancel before consent, provide an incorrect PIN or pairing code on dedicated test credentials, remove from field, renew and revoke a certificate. Enforce retry policy with no automatic resubmission. Establish a new secure session and authorization after field loss. Prove a fresh `9C` signature for two different approved digests, check the expected public key independently and distinguish trust failure from mathematical validity. PIV login, contact signing and VCI each have separate results.
- **S/H/V.** Transport a full [ML-DSA](#29-hardware-backed-post-quantum-signing) public key, certificate chain and signature at each negotiated size, including the shortest final fragment. Require exact total length, no duplicate or missing fragment, independent standards-based verification and explicit hybrid policy. Verify that no seed or private key can leave the device. An implementation that signs outside the card cannot qualify as an on-card signer.
- **S/H.** Verify the initial OPEN on the radio contains no private right, seat or claim ID. A sealed RIGHTS response must match both the fresh request and exact requested set. No second query or mutation of another set.
- **S/I/H.** Capture audit, telemetry, processor events, support exports, caches and UI for every negative path using synthetic fixtures. Fail the build for unauthorized global identifiers, unmasked sensitive fields, secret material or a business effect without a traceable principal. Test card loss and independent issuer revocation through each permitted freshness boundary just before, at and after expiry.
- **I/H/V.** Apply [performance gates](#37-performance-endurance-and-operating-capacity) and [lot acceptance](#35-procurement-and-product-acceptance). Publish the compatibility tuple, evidence reference, denominators, incomplete cases, confidence intervals, loss budget and authorizing parties. No production promotion on a duplicate monetary effect, unauthorized disclosure, unsafe actuation or silent downgrade. Requalify the affected combinations after a change of chip, firmware, OS, reader policy, applet, key role, bureau or operator contract.

---

## 39. Implementation and migration decisions

**Target.** One scan decision path, additive credential proofs, independent authority for each conserved effect and explicit isolation of money, access and personal operations. This is a dependency and acceptance plan. It does not authorize deployment.

### Milestones

Durations are planning ranges for staffed, parallel specialist teams after the relevant dependencies clear. They exclude time waiting for commercial terms, toolchains, samples, scheme approval, production certification and legal review. Start the commercial, regulatory and hardware work immediately on program approval. An unavailable module must not delay a deployable independent service.

| Milestone | Changes in dependency order | Evidence to advance | Reversible boundary |
| --- | --- | --- | --- |
| 0 · Baseline and purchasing, 3–6 weeks | Pin [current behavior](#03-what-the-platform-implements-today) and supported device list. Classify permitted purposes, loss owners, data boundaries and rollback authority. Request [evaluation evidence](#35-procurement-and-product-acceptance). Obtain issuer namespaces, test keys and privacy review. | Existing tags, scanner, analogues in both wallets, roster and batch tests reproducible. Named owners for the application and management keys. | No field change. No dependency on a combined card. |
| 1 · Contract and storage, 4–8 weeks | Agree shared DTOs, explicit purposes, generation and step identity, new scopes, scanner privileges and compatibility negotiation. Add empty issuer, subject, carrier, binding, reader, transaction, receipt, revocation and outbox tables. Introduce grant principals and inventories. | Older SDK, native and Worker combinations behave identically with all new features disabled. Closed routes reject uncommissioned devices. | Disable new writers. Retain additive tables and historical ingestion. |
| 2 · Selection, 5–8 weeks | Project current rights. Add a read-only comparison inside the existing decision path using already verified evidence. Resolve all pages with revisions. Enable ranking for selected low-risk online sessions. | Explain every difference including candidate 5 and 9. No new holder linkage by inference. Zero unintended debits, expanded scope or duplicate admissions. | Revert new selection only for legacy nondelegated rights. Route unresolved choices to assisted handling. |
| 3 · Reader and credential, 8–16 weeks after samples | Build typed native and desktop interfaces, HSM-backed issuance, Java presentation, contracted native profile, readback jobs and recovery. Stage per transport and issuer. Start with blank test stock. | Interoperable vectors, independent security review, field-loss recovery, memory reserve and performance on each named combination. | Stop new issuance and disable only affected routes. Reissue a compatible alternate after resolving previous rights. |
| 4 · Offline venue, 8–14 weeks | Add snapshots, local journal, fenced allocations, batch intake, reconciliation and exception handling. First nonexclusive membership. Then one local event authority and explicit gate allocations. | Two isolated gates, leader loss and reconnect prove [invariants](#20-offline-authority-and-reconciliation). Closed-organization evidence is recoverable. Measured freshness and controlled shutdown. | Stop new allocations, reconcile and close current generations before reopening cloud writes. |
| 5 · Controllers and transit, 3–9 months per independent program | Commission access ports and leases with the property operator. Separately qualify private fixed-fare travel, then journey reconstruction, inspection and clearing with named operators. | Local safety acceptance, recorded controller delivery tests, signed fare agreements, demonstrated tariff corrections and loss limits. | Return ownership to the contracted operator through positive exclusion. Preserve access incident and trip evidence. |
| 6 · Money, 4–12 months after program approval | Establish merchant ownership and regulated service perimeter. Deliver hosted setup, explicit online order and account reconciliation. Separately qualify a ledger and online prepaid book, then a venue allocation. Add the isolated purse only after independent hardware and accounting acceptance. | Approved agreements, custody, independent reconciliation including refunds and disputes, assessed terminal, monitored limits and funded exceptions. | Stop new sales or allocations by program. Continue recovery, payouts, refunds and disputes. Never switch to an unapproved tender. |
| 7 · Optional personal functions, independent qualification | Start with an external authenticator and an approved signing companion. Qualify a separate card application only with a consenting issuer, middleware and verified privacy boundary. Run post-quantum evaluations separately. | Independent signature validation, PIN and RF removal tests, relying-party acceptance, documented licensing and issuance. | Withdraw enrollment and renewals, retain historical trust evidence and revocation service. |

The streams for entitlement selection, card engineering, native transports, venue control, payment contracting and personal signing can proceed in parallel after a common decision vocabulary. Financial or physical authority may not be delegated until its own recovery path is available. A successful online admission pilot says nothing about the readiness of an offline purse.

### Compatibility and backfill

1. **Expand.** Use the repository's next free migration numbers and tenant keys. Introduce [schema groups](#33-records-constraints-and-transaction-boundaries) in dependency order. Add program-specific records with their services. Stage nullable references to existing rows before enforcing required links. Do not rewrite historical migrations. A private financial store has its own schema history and reconciliation proofs.
2. **Coexist.** Deploy consumers of new optional fields before producers. Keep each auxiliary Worker compatible with the preceding main Worker through a deployment. Coordinate the [contract changes](#34-api-bridge-and-event-contracts) with native operation lists, SDK generation, OpenAPI, changelog, route, grant and audit inventories, fixtures and snapshots. Preserve old request schemas and payload bounds. No privileged capability is inferred from a version string.
3. **Project.** Traverse by organization, mode and stable keyset. Use a high-water mark and capture concurrent changes including removals and ownership generations. Check exact counts, eligible-right sets and active binding constraints per source revision. Keep ambiguous relationships unlinked. A user-bound tag remains a user binding under existing scope until re-enrollment. Never derive private people from matching emails, SUN secrets from a digest or stored money from pass values.
4. **Compare.** Compute both decisions in a single verified request, recording redacted reason differences. No second SUN counter claim, appearance of a new device credential, receipt, grant, processor call or actuation. Prove a free alternative was considered. Do not replay a historical purchase against a live service.
5. **Activate.** For any legacy offline occurrence require the [old-gate closure checks](#20-offline-authority-and-reconciliation) before transferring rights. An expired roster can still have unuploaded admissions. Start with a clean occurrence if the older equipment cannot provide sufficient evidence. Require the intersection of organizational entitlement, policy, deployed build, commissioned installation, profile, assurance and service readiness. Proposed server switches are `credential_selection`, `credential_presentation`, `credential_issuance`, `venue_authority`, `card_mutation`, `merchant_orders`, `wallet_allocations`, `access_controller`, `transit_validation` and `personal_signing`. Scope each by mode and cohort. Default off. An emergency stop prevents new authority while historical status, revocation, receipt intake and settlement remain available.
6. **Contract.** Retire a compatibility path only after the last client, grant, artifact, outstanding card and retained receipt needing it have an explicit replacement, verifier or retirement decision. Lifelong cards require a longer verification horizon than mobile releases.

### Pilot limits and go-live

A pilot may use one staffed event, an existing Basic or TrueTag listing for low-risk lookup, supervised Java developer cards, test-only issuer keys, a small seat partition or a companion signer. It may use synthetic monetary units only in a segregated test program. No production policy may depend on common development keys, ad hoc AIDs, online-only revocation for disconnected devices, manual deduplication as a conservation mechanism or assumed dual-card interoperability.

Start with staff and a bounded loss ceiling, then one issuer and one site, then multiple independent issuers. Require a complete operating cycle including shutdown, delayed uploads and reconciled exceptions before expansion. Review the [conformance matrix](#38-conformance-and-acceptance), supplier build records, accessibility and support outcomes, data handling, throughput and reconciliation with the owners of each enabled service. Certify combinations separately.

**Rollback distinction.** A software rollback can withdraw future issuance and selection. It cannot undo a completed card write, reverse a customer's signature, re-lock a door after passage or retract a bank instruction. Recover the original result, keep old verifiers available, preserve the evidence and compensate only at the owning authority. A disconnected reader cannot observe a new stop instantly. Its pre-issued ceiling and expiry bound remaining exposure.

---

## 40. Decisions awaiting evidence

These are release gates. A missing answer disables the indicated capability. Other profiles may proceed independently. The [supplier questionnaire](#35-procurement-and-product-acceptance) specifies the evidence format and [conformance](#38-conformance-and-acceptance) defines acceptance.

### Before committing to a product

| Owner and decision | Required evidence | Decision until resolved |
| --- | --- | --- |
| Carrier issuer and card manufacturer · who controls the card? | Named order code, OS build, interface options, licences, issuer and partner domain rights, authority after supplier failure, secure servicing and lifecycle dates. Signed deviation list against [silicon requirements](#08-card-platforms-and-procurement-baseline). | No production order. Use development media only with test keys. |
| Card engineering · does the security profile actually fit? | Load and update the largest allowed layout. Prove usable RAM, atomic capacity, simultaneous NVM, P-256, HPKE, S16 in both directions, on-card key ownership, timing and recovery under RF loss. | Reduce declared offline capacity or change build. Do not weaken the authenticated channel. |
| Native licensee and issuer · is the combined version usable? | Exact EV3 option, licensed memory, routing including first SELECT, application rights, Classic disablement, independent key changes and proof of isolation on the same personalized card. | Java-only plus independent operator medium. No cross-environment write. |
| Mobile and device leads · which combinations are supportable? | Recorded iPhone and Android OS/AID outcomes, reader firmware, ACS SDK terms, CCID slot behavior, BLE reconnect tests, SAM and continuous-use results. | Advertise capabilities per qualified tuple. Prefer built-in phones for supported tasks. Require guided retap or station for the rest. |
| Privacy and identity leads · what may a verifier learn? | Data inventory including RF identifiers, response lengths and default applications. Approved retention, issuer and relying-party contracts, subject notices, claim sources and assurance. | Pairwise minimum disclosure. No government identity, public PIV or silent attribute claims. |
| Procurement and finance · what is the delivered cost? | Competing comparable written prices for exact configurations, royalties, minima, bureau, HSM, terminals, recovery, lead time, NRE and renewal. | Treat the [lab budget](#36-cost-model) as the only priced starting scope. |

### Before enabling a service

| Responsible parties | Question and proof | Default if unanswered |
| --- | --- | --- |
| Organizer and venue operator | Which writer owns capacity, ticket and presence at each instant? Verify fencing, recovery, staffing and acceptable stale admissions under realistic outages. | No strict disconnected entry without allocation. No side entrance using stale QR credentials. |
| Property owner, installer and local authority | Which controller, keys, safety states, alarm integration, emergency procedures, accessibility and denial horizon are approved per opening? | No actuation. A verified credential can produce a decision for demonstration only. |
| Transit operator and clearing partners | Which media and keys may be issued? Who sets tariffs, dispute windows, concessions, missing taps and inter-operator liabilities? Obtain end-to-end validation and clearing acceptance. | Closed test network. No acceptance claim for an existing public system. |
| Program owner, ledger operator and counsel | Who holds funds and bears fraud, refunds, cash redemption and stranded allocations? Establish jurisdiction, licensing, permissible backing, controls, independent books and assurance for each channel. | Keep pass units nonmonetary. No prepaid balance or spending delegation. |
| Seller, acquirer and processor | What is the approved transaction classification, mandate text, purpose separation, authentication and dispute handling? Confirm limits and written allocation of deferred loss. | No linked collection without approval. Require explicit customer confirmation on an approved online path. Deferred and express modes stay off. |
| CA, applet vendor and relying parties | Does the supplied applet support fresh NFC 9C signing on the specified reader and middleware? Who trusts the chain and validates historical signatures? | Contact companion only where trusted. No VCI or legally qualified signature claim. |
| Cryptographic engineering and relying parties | Can a purchasable controller generate, retain and use a finalized ML-DSA key at the required interface power and latency, with verified certificate and signature formats? | Independent evaluation. Maintain an accepted classical signer. |
| Site reliability and data owners | What are the measured grant cost, growth, backlog, loss ceiling, retained proof lifetime and recovery point for each deployment? Verify restore without reopening old writers. | Cap scale to the measured envelope. Withhold additional deployments until closure and recovery drills pass. |

Revisit the [decision record](#01-architecture-decisions) when a named dependency changes. Attach a versioned capability record to the affected product, including supplier evidence, test scope, outstanding exceptions, authorizing party and withdrawal date. Silent firmware, applet or manufacturing substitutions trigger requalification.

---

## 41. Research basis and evidence register

**Evidence date 26 December 2026.** Commercial listings and documentation can change. Use the revision identified with each claim. Exact product options, rights and stock require a written offer. No purchase, supplier outreach or live personalization was performed for this design.

### Reading the evidence

| Evidence | What it supports | What remains open |
| --- | --- | --- |
| Checked source | Specific behavior at a pinned Git commit. [Execution traces](#03-what-the-platform-implements-today) distinguish local and main. | Deployment, enabled features and actual field hardware. |
| Published standard or specification | Interoperable requirements within the stated edition and options. | Which option a particular applet, device, authority or relying party implements. |
| Draft, example or research experiment | A direction, encoding example or demonstrated result under stated conditions. | Stable interoperability and qualification. No automatic production dependency. |
| Vendor data sheet, security target or validation | Documented feature or evaluated boundary of that exact product. | Configuration, issuer privileges, other co-resident applications and end-to-end approval. |
| Catalog, sample or reference code | An offered product or one way to implement a flow. | Continuing availability, suitability, price at other quantities and commercial rights. |
| PassBook proposal | Local policy, protocols, capacity calculations, synthetic records, schedules and acceptance targets. | Implementation, operational measurement, commercial approvals and independent assurance. |

Static tracing starts at bridge inputs or route registration, follows services into repository statements and checks the matching contracts, migrations and tests. Compare the [supplied tree](https://github.com/vladzaharia/passbook/tree/06cb6d6fc14f62cf023a2664afa160b1c45c0d92) with the [integration tree](https://github.com/vladzaharia/passbook/tree/0cea716cf562f949d6f1418ce9b21680cfc7fbe3). Earlier design notes supply context. Active code resolves differences. A source inspection is not a field observation.

### Primary sources by decision

The chapters cite specific pages, sections, product sheets, repositories, platform references and dated prices next to the decisions they inform. This is a short index of the governing sources.

| Decision | Primary sources and status | Interpretation |
| --- | --- | --- |
| Tags and native media | [NXP AN10927 §§2–3](https://www.nxp.com/docs/en/application-note/AN10927.pdf), [NXP NT4H2421Gx §§2, 8–10](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf), [AN12196 §§3–4](https://www.nxp.com/docs/en/application-note/AN12196.pdf), [short data sheet, §§2, 3, 6–10](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf), [AN10922 AES diversification](https://www.nxp.com/docs/en/application-note/AN10922.pdf) | NXP documentation. Restricted command details and SAM integrations need authorized documentation and tests. |
| Card OS and domains | [NXP fact sheet, p. 2](https://www.nxp.com/docs/en/fact-sheet/JCOPID2A4FS.pdf), [JCOP 4.5 P71 Security Target Lite, rev. 2.9](https://commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/NSCIB-CC-2300127-02-STLite.pdf), [Oracle Java Card 3.0.5 runtime, chapters 6–7 and 11](https://docs.oracle.com/cd/E59935_01/JCCRE.pdf), [GlobalPlatform Card Specification 2.3.1](https://globalplatform.org/wp-content/uploads/2018/05/GPC_CardSpecification_v2.3.1_PublicRelease_CC.pdf), [SCP03 Amendment D v1.2](https://globalplatform.org/specs-library/secure-channel-protocol-03-amendment-d-v1-2/) | Separate advertised platform features, evaluated build and requested management privileges. |
| Evidence encoding | [RFC 8949 §4.2.1](https://www.rfc-editor.org/rfc/rfc8949.html#section-4.2.1), [COSE_Sign1, RFC 9052 §§4.2, 4.4](https://www.rfc-editor.org/rfc/rfc9052.html#section-4.2), [RFC 9864 §2.1](https://www.rfc-editor.org/rfc/rfc9864.html#section-2.1), [RFC 9180 HPKE](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3) | Published formats and suites. The PassBook command profile and application IDs remain proposals. |
| Telephones and desktop | [NFC Tag Reading capability](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.nfc.readersession.formats), [`NFCTagReaderSession.Configuration`](https://developer.apple.com/documentation/corenfc/nfctagreadersession/configuration), Android [reader mode](https://developer.android.com/reference/android/nfc/NfcAdapter) and [IsoDep](https://developer.android.com/reference/android/nfc/tech/IsoDep), [ACS reference manual v2.02, section 1.1](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf), [ACS product and download page](https://www.acs.com.hk/en/products/622/acr1555u-secure-bluetooth%C2%AE-nfc-reader/) | Official platform interfaces and reader specifications. Verify driver, SDK and firmware against each use case. |
| Admission and accounting | [O'Neil's escrow transactions](https://cs.umb.edu/~poneil/EscrowTM.pdf), [Bailis et al. on coordination and invariants](https://sites.cs.ucsb.edu/~rich/class/cs293b-cloud/papers/bailis-avoidance.pdf), [SQLite durability rules](https://www.sqlite.org/pragma.html#pragma_synchronous), [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) and [Paid D1 limits](https://developers.cloudflare.com/d1/platform/limits/) | Research on preserving invariants, local durability and hosted database boundaries. Local loss budgets are policy choices. |
| Access and transit | [SIA OSDP Secure Channel](https://www.securityindustry.org/industry-standards/open-supervised-device-protocol/), [Aliro 1.0](https://csa-iot.org/newsroom/introducing-aliro-1-0-a-unified-standard-to-transform-the-access-control-ecosystem/), [ISO 24014-1:2021](https://www.iso.org/standard/72507.html), [ISO/TR 21724-1:2020](https://www.iso.org/standard/71511.html), [Calypso specifications](https://calypsonet.org/calypso-specifications/), [CIPURSE specifications](https://osptalliance.org/cipurse-specifications/), [ORCA's product terms](https://www.myorca.com/en/terms-of-use/) | Specifications and operator rules. Commercial acceptance requires the operator's participation. |
| Merchant program | Stripe [merchant-of-record guidance](https://docs.stripe.com/connect/merchant-of-record) and [Stripe Terminal documents deferred authorization and decline risk](https://docs.stripe.com/terminal/features/operate-offline/collect-card-payments?reader-type=internet&terminal-card-present-integration=terminal&terminal-sdk-platform=ios), [Visa Core Rules, 24 October 2026, Table 5-19, pp. 467–468](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf#page=467), [Mastercard Rules, 1 December 2026, §7.6.7](https://www.mastercard.com/content/dam/mccom/shared/business/support/rules-pdfs/mastercard-rules.pdf#page=163) | Provider behavior and dated scheme terms. [Program analysis](#25-paying-a-participating-merchant-by-reference) covers exceptions, approval and future issuing. |
| Stored value and identity law | [FinCEN's prepaid access guidance, questions 1–4 and 16–17](https://www.fincen.gov/resources/statutes-regulations/guidance/final-rule-definitions-and-other-regulations-relating), [Regulation E §1005.20](https://www.federalreserve.gov/frrs/regulations/section-100520-requirements-for-gift-cards-and-gift-certificates.htm), [RCW 19.230.010(6), (18), (20)](https://app.leg.wa.gov/RCW/default.aspx?cite=19.230.010), [Washington's acceptable forms of ID](https://app.leg.wa.gov/WAc/default.aspx?cite=314-11-025) | United States and Washington examples. [Specialist review](#26-regulatory-and-acceptance-decisions) determines actual scope. |
| Identity and signature | [NIST SP 800-63A-4](https://pages.nist.gov/800-63-4/sp800-63a/ial/), [W3C Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/), [ETSI EN 319 142-1 V1.3.1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf), [RFC 5652 §5.4](https://www.rfc-editor.org/rfc/rfc5652.html#section-5.4), [FIPS 201-3 §4.2.2.4](https://pages.nist.gov/FIPS201/frontend/), [SP 800-73-5 Part 1 §§2.2, 3.2.1, 3.3.2, 5 and Tables 1–5](https://csrc.nist.gov/pubs/sp/800/73/pt1/5/final), [Part 2 §§3–4, Appendices A.4 and A.6](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-73pt2-5.pdf), [SP 800-78-5 Tables 1 and 8–10](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-78-5.pdf) | Published identity, signature and PIV references. Compare individual [NIST PIV application validation list](https://csrc.nist.gov/Projects/nist-personal-identity-verification-program/validation-lists/piv-card-application-validation-list) entries before relying on optional features. |
| Post-quantum | [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final), [RFC 9881, X.509](https://www.rfc-editor.org/rfc/rfc9881.html), [RFC 9882, CMS §§2–4](https://www.rfc-editor.org/rfc/rfc9882.html), [RFC 9964, JOSE and COSE](https://www.rfc-editor.org/rfc/rfc9964.html), [revision 6 working drafts](https://pages.nist.gov/piv-standards/), [GSA detailed experiment](https://www.idmanagement.gov/experiments/gsa-pqc-experiment/) | Published signature and container standards, PIV work in progress and an experiment have distinct status. |
| Product and prices | [Card comparisons](#08-card-platforms-and-procurement-baseline), [routing evidence](#13-combined-java-card-and-desfire-credentials), [device requirements](#35-procurement-and-product-acceptance) and [dated price tiers](#36-cost-model) | Commercial profile, advertised capability and unquoted requirements remain separate. |

### Verification boundary

The [encoding fixtures](#11-card-data-formats-and-interoperability-vectors) are synthetic. Independent decoding and public-key verification checked the supplied debit receipt, its amount, effect digest and signature. A changed signed input failed verification. The printed DESFire examples were decoded to check field sizes, dates, generation and transaction amounts. APDU fragment offsets, memory totals, cost subtotals and the ledger state examples were checked arithmetically. The proposed TypeScript snippets were bundled against the shared contracts on the pinned main snapshot. Four expected inputs and twelve invalid shapes gave the specified results. These checks do not validate an issuer, device or transaction. The two SQLite DDL examples were exercised against small synthetic parent tables to check positive and negative constraint cases. They do not constitute migrations or establish Worker consistency under concurrency.

All [acceptance cases](#38-conformance-and-acceptance) for the proposed system are requirements for a future implementation. No physical tap, SAM load, production card personalization, secure-element interoperability test, performance benchmark, bank authorization, signing ceremony, compliance attestation or legal opinion is represented by this document.
