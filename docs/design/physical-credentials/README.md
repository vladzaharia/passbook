# PassBook physical credentials

**Production design · 26 December 2026 · proposed**

One card can represent many independently issued credentials. The scanner already knows what the person is trying to do. It requests proof for that purpose, selects the right entitlement and commits any change at one authorized writer. A public skating tap cannot select the staff door, spend a ticket unnecessarily or charge a linked payment method.

[Read the consolidated specification](specification.md) · [Download the PDF](specification.pdf) · [Edit the cost model](cost-model.xlsx)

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
| 01 · Direction | [30 decisions](decisions.md) · [Production architecture](architecture.md) · [Existing system and ten traces](existing-system.md) |
| 02 · Identity and entitlement | [Domain model](domain-model.md) · [Identity and disclosure](identity.md) · [Profiles and TrueTags](credential-profiles.md) · [Selection and four-organization example](credential-selection.md) |
| 03 · Cards | [Platform evidence](silicon.md) · [Applet boundaries](applet-architecture.md) · [Java Card](java-card.md) · [Data formats and vectors](card-data-formats.md) · [DESFire](desfire.md) · [Dual cards](dual-card.md) |
| 04 · Readers and issuance | [Automatic discovery](reader-architecture.md) · [iOS](ios.md) · [Android](android.md) · [Desktop and ACR1555U](desktop.md) · [Embedded readers](embedded-readers.md) · [Enrollment and lifecycle](enrollment.md) |
| 05 · Offline services | [Authority and capability matrix](offline-architecture.md) · [Events](events.md) · [Access control](access-control.md) · [Transit](transit.md) |
| 06 · Money | [Prepaid accounts and purse](stored-value.md) · [Linked payments and issuing](payments.md) · [Regulatory decisions](compliance.md) |
| 07 · Personal applications | [Digital signatures](signing.md) · [PIV and VCI](piv-vci.md) · [Post-quantum signing](post-quantum.md) · [Application catalog](application-catalog.md) |
| 08 · Platform integration | [Security and privacy](security.md) · [Repository integration](backend-integration.md) · [Data model and constraints](database.md) · [APIs and bridges](api-contracts.md) |
| 09 · Qualification | [Equipment and supplier questionnaire](procurement.md) · [Costs](costs.md) · [Performance and capacity](performance.md) · [Acceptance tests](testing.md) |
| 10 · Delivery | [Migration roadmap](migration.md) · [Open questions](open-questions.md) · [Evidence and references](references.md) |

## Scope of evidence

The supplied checkout is `06cb6d6fc14f62cf023a2664afa160b1c45c0d92`. The fetched main branch is `0cea716cf562f949d6f1418ce9b21680cfc7fbe3`, the same commit as the previous investigation. Both were inspected. Integration paths target the latter. Existing raw NFC scans stop offline. The offline code roster has narrower guarantees than the proposed card protocols.

This is a design artifact. The specifications, schemas, protocol examples and rollout gates are proposals. Commercial observations are dated. The exact card combination, licenses, RF behavior and acceptance by financial, identity, transport and building operators remain to be qualified.
