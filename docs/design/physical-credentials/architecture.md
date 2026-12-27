# Production architecture

**Decision.** Issue an identifier or authenticated tag with independent issuer relationships. Keep the person at the account boundary and the credential bindings at each issuer. Resolve a presentation against a specific transaction purpose, then spend a right at exactly one authority. Ordinary admission should work with a cheap tag or a digital pass. Require stronger evidence when the cost of an unauthorized action warrants it. Issue the [shared retail TrueTag](public-supply.md) for everyday participation. [Programmable and DESFire options are on hold](hardware-hold.md).

**Before arrival.** An issuer pins [the time and consequence of each request](pass-sharing.md) to the pass. Ask at addition where practical. An advance decision can authorize one later view. Optional service never delays the protected action.

**A first visit.** Alex presents a card for a day pass. The scanner sends the evidence once. The scan service finds the right enrollment and checks any required policy. If a current consent covers the exact fields, the named viewer can redeem the permitted view. Otherwise the next step is customer review or help. Several minutes of conversation can follow a read. Keep the RF session short and never hold a place or a database lock during the conversation.

**A return visit.** The scanner uses the same pass and staff policy. Ordinary profile changes propagate to authorized views. Previously declined requests remain suppressed. At a busy event with no profile requirement the scanner skips this entire disclosure branch.

## Boundaries

```mermaid
flowchart TB
  P[Account and Person] --> I[Assignment]
  O[Issuer] --> C[Credential and binding]
  I --> C
  C --> S[Personalization job]
  K[Issuer key service] --> S
  S --> H[Physical carrier]
  H --> R[Reader and signed intent]
  R --> V[Central TrueTag verifier]
  V -->|Scoped evidence| A[Assigned admission writer]
  A -->|If required| D[Consent or staff case]
  A -->|Durable result| G[Scanner or local controller]
  G --> L[Gate and passage record]
```

A separate organization-specific Basic path provides an identifier match, with its own evidence floor. The diagram shows a registered shared TrueTag. Existing anonymous stock bypasses account linkage.

```mermaid
flowchart TB
  R[Paired reader] --> API[Worker and scan guard]
  API --> G[Pass and scan services]
  G --> DB[(D1)]
  G -->|If required| P[Profile check]
  P --> DB
  P --> D[Desk or manager]
  DB --> Q[Outbox and jobs]
  R -->|Delegated inventory| L[Local writer]
  L -->|Signed journal| API
```

For the retail TrueTag, a trusted host sends a sealed message through the assigned writer to the central verifier. Only that verifier resolves the physical carrier. The organizational writer checks one scoped verdict before deciding. See the [fast lane sequence](venue-speed.md) and [five layer diagrams](card-layers.md).

The cloud and venue are alternative writers for a given right. Shared verification can be central even when the admission decision is local. No operation waits on two independent authorities to commit atomically. The physical actuator is downstream of the decision. The diagram omits the separate, user-initiated certificate client and processor-hosted checkout by design.

| Responsibility | Source of truth | What can be copied |
| --- | --- | --- |
| Person, account recovery, possession history | Restricted [account and profile service](person-profile.md) | An audience-specific subject and the currently authorized fields or claims |
| Membership, ticket terms, event, access policy | Existing tenant pass and scan modules, or a contracted partner | Signed, scoped facts or a time-bound delegated decision policy |
| Current holder of a mutable right | Authority assignment and generation in the owning service | A read-only projection elsewhere. Only disjoint slices may be delegated. |
| Admission, occupancy, route or spend decision | Designated writer during its generation | Authenticated receipt, reason and later projection |
| Cash liabilities and merchant payables | Balanced ledger of the legally responsible program | Reconciled balance and separately labelled unsettled activity |
| Bank authorization and payout | Provider records per merchant account | Idempotent intent, verified events and reconciliation references |
| Card proof | Non-exportable key or issuer-verifiable MAC in its own domain | Public trust material and one transaction's evidence |

## A protected visit

Resolve one eligible pass before requesting any profile data. The existing [ordinary scan](existing-system.md) remains the path for an admission that needs none. A protected transaction calls the [check service](consent-protocol.md). A current authority can return an allowed, purpose-specific result, ask the customer to decide, or refer to staff. A previous refusal suppresses the question until an authorized reset. Staff can also record a [card-only alternative or limited exception](staff-exceptions.md). The device can [call a manager](on-device-manager.md) through Help. Neither Help nor an admission override can release personal details. Revalidate all required decisions in the business commit.

## Deferred comparison for a programmable credential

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

## Invariants that survive changes of technology

1. **Scope before discovery.** A paired scanner or approved controller chooses tenant, mode, audience, event or place, action, assurance floor and allowed applications. An account appearing in four organizations creates no right to query the others.
2. **Evidence before selection.** Bind the evidence to the expected profile and, when supported, the transaction. A failed secure operation is never retried as a UID. A named action is never substituted by the card or by ranking.
3. **Selection before consent.** Identify the exact right and disclose consequences. Free entry cannot debit value. Reading the same card twice cannot implicitly select a second ticket, change a funding source or approve a document.
4. **One writer per unit.** Ordinary replicated grants can prove nonexclusive facts such as monthly eligibility. A ride, seat, entry token, capacity slot or cent that must be conserved requires exclusive state. Transactions may consume multiple units only inside a single writer or through explicitly reserved and compensated steps.
5. **No success by silence.** After a potentially committed write, the outcome is pending until the authorized result can be recovered. A new tap, radio reset, timeout, lost message or API retry cannot generate an independent debit.
6. **Independent revocation.** Revoking organization B's credential must not alter A's pass, C's journey or the user's certificate. Carrier loss can fan out to all issuers. Propagation, proof of erasure and final financial settlement are distinct milestones.
7. **Separate trust domains.** A reader's ability to verify a credential conveys no signing, load, refund, card-management or payment privilege. Ordinary scans never select PIV, FIDO or bank applications.

## Why this replaces the block model

Pure server references give excellent renewal and replacement but little disconnected assurance. User-editable blocks cannot authenticate the issuer, isolate updates, enforce offline debit limits or establish a transaction order. Fully self-contained copies of every pass make revocation, transfer, backup and cross-device money conservation harder. One applet per pass wastes code and provisioning capacity. One global card number gives every venue a correlation handle.

Store only bounded references and optional [signed low-risk terms](offline-tags.md) on existing media. Spendable offline money requires an exclusive allocation to a trusted writer. Applets, native applications and card purses are [deferred](hardware-hold.md). A conventional ticket needs its own record only for disconnected validation or redemption. The account can hold many more passes than any one carrier.

## What must be true before committing to production

- **Card.** A named public SKU, stock verification, privacy review, qualified reader matrix, programming, key custody, anti-replay, replacement and disposal tests under the applicable [acceptance plan](procurement.md).
- **Reader.** A supported transport can actually reach the chosen application, maintain the required secure session and recover a torn transaction. A phone may be excellent at membership and unsuitable as an isolated unattended financial terminal.
- **Operator.** The operator assigns financial loss, stale revocation, controller outage and exception handling to named parties. No issuer may force another issuer to accept a weaker policy.
- **Integration.** Existing digital passes, tags, API clients and old reader firmware retain their supported behavior. New features activate by version, entitlement and measured capability. No new action appears to an old reader as basic check-in.

[Domain model](domain-model.md) defines ownership. [Offline architecture](offline-architecture.md) defines authority changes. [Backend integration](backend-integration.md) places them in the repository. [Decisions](decisions.md) records alternatives and reversal conditions.
