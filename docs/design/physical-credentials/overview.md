# How one card works across organizations

**The account holds the person’s details. The card identifies a set of possible passes. Each organization decides what its passes permit.** A customer can join a second gym, change a photo or renew a membership without replacing the physical card. An anonymous ticket can remain anonymous.

Issue Basic or TrueTag cards from blank stock. Use publicly sold NTAG 424 DNA stock for the standard registered card. A fresh, verified dynamic read gives evidence about the tag. It cannot establish who is holding it. The current verifier scopes each TrueTag to one organization. The proposed shared service adds central verification, issuer-specific references and independent bindings.

## One profile, separate permissions

A customer enters personal details once under Account. A request names the issued pass, recipient, purpose, duration and exact information. City can be shared without an address. “18 or over” can be checked without sharing a birth date. Review sharing [on the issued pass](pass-sharing.md). Account can also show what applies on each card.

- **When to ask.** Mark each request required or optional. Ask [when the pass is added or at first scan](pass-sharing.md). A missing or declined optional answer never blocks entry.
- **Accept or Decline.** Show the same choice online, in Lobby or on a scanner held upright or turned 180° toward the customer. Protect shared displays. Authenticate the customer independently before releasing private facts.
- **After declining a required check.** Show “Please see the desk” instead of asking again. Call a manager to the device if needed. Authorized staff can add information to that card alone, reset the question once, or skip a waivable check for the beneficiary of that pass. Only the customer can grant access.
- **When information changes.** Show the current photo prominently and permitted earlier ones beside it. Changes since the previous visit to this location are clickable. Ordinary edits need no further approval. A saved birth date requires an administrator and verified evidence to correct.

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

Prepare the event, allowed cards and eligible benefits before the crowd arrives. A fixed reader captures the message and releases the card immediately. The green signal waits for verification and a recorded admission. On qualified lanes the proposed targets for 95% of routine taps are **100 ms to signal that the card can leave, 200 ms to verify it and 250 ms to return the recorded decision**. All three clocks start at detection. These are design goals. The line also depends on people, staff, barriers and exception handling.

## Where decisions live

| Connection | Who can authorize entry |
| --- | --- |
| Connected | A smaller venue can use cloud check-in. A busy event assigns its inventory and occupancy to a local service before gates open. |
| Venue network only | The assigned venue can keep admitting where proof is also verifiable locally. A shared TrueTag requires the central verifier for a fresh dynamic verdict. Offer a separately issued local credential or an attended exception path when that link is down. |
| Fully isolated | Assign exclusive tickets and capacity in advance or refuse a scarce action. Two isolated copies of the same list cannot guarantee single use. |

## What belongs on the card

- Keep passes, ownership, guest limits and recovery online. Basic tags can carry [compact v1 terms](offline-tags.md) for low-risk checks. Copies can still verify.
- Keep personal data and permissions off NFC. [Java Card, DESFire and combined media](hardware-hold.md) remain on hold. Neither active tag family can enforce a purse.
- Reserve funds before offline spending. A saved card reference cannot guarantee bank approval. Require independent purchase approval or personal signing consent.

## What can be bought

Use existing devices for the profile trial at **USD 0** incremental hardware. With the owned ACR1555U, ten TrueTag blanks add **USD 8**. Add ten Basic blanks for **USD 11** total. With a second RF reader the total becomes **USD 79** before delivery, taxes, personalization or labor.

Compare [five card diagrams](card-layers.md), [public purchasing limits](public-supply.md) and [30 decisions](decisions.md), or follow [one person through four organizations](credential-selection.md).
