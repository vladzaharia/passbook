# Decision to defer programmable and DESFire cards

**Scope decision, 26 December 2026.** Keep the existing physical credential families, **Basic** and **TrueTag**. Use normal code, Wallet and VAS channels where supported. The profile, customer choice, staff alternatives, fast admission and guest entry all work at the service boundary. None justifies a chip change. Set the active order quantity, installation work and acceptance dependency for Java Card, DESFire EV3 and combined media to zero.

The detailed [Java](java-card.md), [DESFire](desfire.md) and [combined](dual-card.md) specifications record alternatives for a later comparison. Interpret any *choose*, *require*, budget, protocol vector or test in those studies only within that conditional alternative. No pilot purchase, partner negotiation, applet, signing accessory, SAM, AID declaration, controller replacement or manufacturing contract follows from this design.

## Which missing capability would change that decision?

| Case | Active design and constraint | Reason to reopen a study |
| --- | --- | --- |
| One person, many independent issuers | Central account, per-issuer subjects, live grants and revocation. Shared TrueTag verification is central. | Repeated need for offline, unlinkable challenge presentations to mutually independent verifiers. Evaluate Java with randomized RF identity, reader authentication and issuer keys. Measure correlation beyond the APDU. |
| Fast event entry | Preload selection. Send one sealed read. Commit at the assigned cloud or venue writer. Keep optional profile work off the hot path. | Recorded failures of service availability or latency after tuning local networking, prepared credentials and the writer. Compare against an issuer-only local credential using the same real gate, including RF loss. |
| Controlled doors or transit | Integrate a cooperating controller or operator and its approved credential. | An operator requires a particular DESFire application and provides its profile, key rights, test facility, controller path and operating agreement. Never import another badge. |
| Isolated ticket or prepaid debit | Assign disjoint allocations to one writer or refuse. A signed hint can be copied. | A documented need for value to move between completely disconnected readers with the holder. Compare accountable purse, receipt, interruption recovery, write endurance, theft loss, cost and program approvals. |
| Combined physical card | Independent services over existing media. No dependency between a visit and a private key. | Both separate studies now justify deployment, a single physical card has additional measured value and one buyable configuration passes both suites. |
| Personal signing | Keep an independent authenticator, preview and explicit approval. | A relying party requires the card itself to sign and a specific applet, certificate and middleware combination proves the exact transport, trust and privacy requirements. |

## Purchase and qualification rule

1. Compare the current tag and the best simpler alternative against the same workload, privacy envelope, assurance, failure rate, duty cycle, offline loss limit and staff effort. Measure whole-lane throughput as well as chip time. Document the unsatisfied requirement before considering procurement.
2. Require a publicly orderable part and revision, repeatable stock, customer control of keys, installation and updates, adequate disclosed memory and supported reader stack. Price total issuance, service and replacement with actual quantities. A shop listing, engineering sample or underlying controller cannot establish those rights. A private agreement is a separate business decision beyond the preferred public supply path.
3. Only if reopened, apply the [supplier questionnaire](procurement.md), [silicon evidence](silicon.md) and conditional [test plan](testing.md) to the actual order code. Re-measure at low power and with the final inlay, keys and reader firmware. Test issuance, suspension, return, loss, crash recovery and revocation before adding a capability to the reader allowlist.
4. Require a decision for **each** environment. Keep Basic, TrueTag, code and digital pass users working. Do not turn a failed secure read into a different credential. No duplicate offline balance or shared transaction across environments.

The [active hardware budget](costs.md) covers only what can be evaluated now. Archived prices are dated observations for comparison. No evidence reviewed establishes an off-the-shelf product combining customer-loadable applets, EV3, VCI with fresh 9C signing, FIDO2 and on-card ML-DSA.
