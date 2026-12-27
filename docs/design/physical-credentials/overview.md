# How one card works across organizations

**Issue an ordinary, publicly sold NTAG 424 DNA card as a PassBook TrueTag.** It can represent a season membership, two game tickets and a gym subscription at the same time. The card produces a new authenticated message on each qualifying read. PassBook verifies that message and connects it to the relationship the holder approved for this organization. Each issuer still controls its own passes. A new membership usually needs no card write.

This shared-card service is proposed. Today's secure tags belong to one organization. The standard card suits ordinary admission where the operator accepts a dynamic message as evidence. It cannot prove who is holding it or sign a reader's challenge.

## One profile, separate permissions

**One PassBook account represents one person.** Change your photo once under Account. A gym sees the current photo and the one from your last visit there, without another approval. Staff can open **Name** to see a permitted change. A venue asking only about age sees neither. Set your birth date once. Later corrections require verified evidence and a PassBook administrator. Review what each organization sees and stop future sharing from [your profile](person-profile.md).

## At the gate

The entrance already knows the event and what the operator accepts. At public skating, the season membership wins. At the game, the same tap can bring up two seats. At a staff entrance, the reader requires a separate staff credential. None of those actions can charge a card on file.

```mermaid
sequenceDiagram
  participant R as Entry reader
  participant A as Venue or cloud
  participant V as PassBook verifier
  R->>A: Intent and sealed presentation
  A->>V: Verify for this writer and request
  V-->>A: Verified reference scoped to this issuer and request
  A->>A: Check benefits, prior entry and capacity together
  A-->>R: One decision and a receipt
```

A normal tap admits **one**. A member bringing a friend chooses **Member + 1 guest**. The gym can include two guest entries each month or issue a separate guest pass. The display shows which benefit the visit will use. One confirmed transaction reserves two places and spends one guest entry. If only one place remains, neither entry is used. A retry returns the same receipt. Each person gets a separate passage, so one can leave first.

## At a busy venue

Prepare the event, allowed cards and eligible benefits before the crowd arrives. A fixed reader captures the message and releases the card immediately. The green signal waits for verification and a recorded admission. On qualified lanes the proposed targets for 95% of routine taps are **100 ms to remove the card, 200 ms to verify it and 250 ms to decide**. All three clocks start at detection. These are design goals. The line also depends on people, staff, barriers and exception handling.

## Where decisions live

| Connection | Who can authorize entry |
| --- | --- |
| Connected | A smaller venue can use cloud check-in. A busy event assigns its inventory and occupancy to a local service before gates open. |
| Venue network only | The assigned venue can keep admitting where proof is also verifiable locally. A shared TrueTag requires the central verifier for a fresh dynamic verdict. Offer a separately issued local credential or an attended exception path when that link is down. |
| Fully isolated | A reader needs exclusive tickets or an approved card that can consume protected rights. A capacity limit always needs its own allocation. Two isolated copies of the same list cannot guarantee a single redemption. |

## What belongs on the card

- Keep passes, ownership, guest limits and recovery online. Basic tags can carry [signed terms](offline-tags.md) for low-risk checks. Copies can still verify.
- Qualify Java Card for private challenges and DESFire for compatible operators. A combined card keeps separate keys and transactions.
- Reserve funds before offline spending. A saved card reference cannot guarantee bank approval. Require independent purchase approval or personal signing consent.

## What can be bought

With existing phones and the ACR1555U, ten TrueTags add **USD 8**, ten Basic samples bring it to **USD 11**, and two development benches covering all five profiles total **USD 267** before tax, shipping or labor. No retail build proved every desired capability.

Compare [five card diagrams](card-layers.md), [public purchasing limits](public-supply.md) and [30 decisions](decisions.md), or follow [one person through four organizations](credential-selection.md).
