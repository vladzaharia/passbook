# Physical credentials

**Design and architecture**

![Launch day edition with the PassBook wordmark framed by dark-mode Buddy stickers.](cards/launch.svg)

One account holds the details a person chooses to share. One card can serve several organizations. A tap uses only the right needed for this visit.

PassBook · Proposed architecture · 26 December 2026

## From a tap to an admission

The scanner already knows where it is and what the customer wants to do. It can accept a barcode, a supported Wallet pass, a Basic tag or a TrueTag.

![TrueTag verification produces a scoped reference. The admission service checks rights and capacity, then returns a decision and receipt.](guide/decision.svg)

**At the reader.** A Basic tag supplies an identifier. A TrueTag supplies a changing message. PassBook checks its authenticity and counter. A failed secure read stops.

**At the venue.** The assigned service finds the eligible pass, checks capacity and records the admission. It asks for personal information only if this visit requires it. The ordinary ticket path needs no profile lookup.

**What changes.** Today’s TrueTags belong to one organization. The proposed shared service uses publicly sold NTAG 424 DNA cards. It can add another organization without rewriting the card.

[Production architecture](architecture.md) · [Current system](existing-system.md)

## Four organizations, one account

Alex links a card to a PassBook account. Each participating organization sees a different reference. The rink can revoke Alex’s staff access without affecting the gym.

![Private account and carrier inventory linked to separate rink, gym, transit and convention credentials, with distinct products in each.](guide/issuers.svg)

**The purpose narrows the search.** At public skating, the season membership covers entry. At the hockey game, Alex chooses one or both seats. At equipment rental, staff confirm the skates and the ten-use package drops to nine.

**The issuer sets the rules.** A monthly transit product, a locker lease and restricted doors need their own operator’s approval and compatible hardware. Use a separate credential wherever the shared card provides too little proof.

**Privacy has limits.** The central verifier can observe participating sites. A fixed radio identifier can be seen by nearby readers. Offer separate media when that exposure matters.

[Ownership](domain-model.md) · [All four organizations in detail](credential-selection.md)

## One person, one profile

Alex changes a photo in Account. A gym with permission to see current photos gets the change immediately. A library with permission to see a name and email gets neither photo.

![Personal details and a registered card on the proposed account page.](consent/profile.png)

**Edit once.** Name, preferred name, portraits and contact information live in one private record. Each organization can request only what it needs. Verification belongs to a particular version of a field.

**Keep the right person.** A parent can hold a child’s ticket. A member can bring a guest. Neither action attaches Alex’s profile to the other person. A bearer ticket works without a personal account.

[Profile](person-profile.md) · [Available fields](profile-catalog.md)

## Sharing by card

Open a card in Account to see who is asking, who already has permission and what happened previously. Changing cards changes this list.

![Launch day 4821 shows one request from Arc Fitness, two current permissions and a previous disclosure.](consent/sharing.png)

**Requested.** Arc Fitness wants three facts for a day pass. Alex can open the request, check the exact values privately and accept or decline it.

**Active.** Northside Gym can see the name and photo under its own terms. Alex can stop future sharing without changing the library permission. A new purpose requires a separate decision.

**Previous.** A past one-time view stays in the receipt history. It grants no new access.

[Sharing rules](customer-consent.md) · [Disclosure protocol](consent-protocol.md)

## Hand the choice to the customer

Hand over the scanner upright or turn the entire view 180° for someone standing across the counter. Both buttons face the customer.

![The staff scanner in upright mode.](consent/scanner.png) ![The full scanner consent view rotated 180 degrees.](consent/rotated.png)

**Share precisely.** Arc requests a full name, age range and city for this visit. It receives neither a birth date nor a street address. Other services can request different fields.

**Keep values private.** The shared screen lists the request. To release details, verify the customer separately, usually on their own device. Decline always stops the interaction.

[Customer review](customer-consent.md) · [Reader handoff](reader-architecture.md)

## In the Lobby kiosk

The same choice appears inside the existing check-in flow. The kiosk pauses before admission, and the customer can go back without giving an answer.

![The existing Lobby panel presents Arc Fitness and the fields requested for the day pass.](consent/kiosk.png)

**Accept.** For this request, only a named desk reviewer may see the three approved details once. If a human check is still needed, the kiosk waits or directs Alex to staff.

**Decline.** Show “Please see the desk.” On a later visit with the same declined request, go straight there. Keep the reason private. Alex can use **Get help** to bring a manager over or **Done** to leave.

[Lobby and dedicated readers](embedded-readers.md) · [Choice and proof](consent-protocol.md)

## Three choices at the desk

A staff member can help after a decline. The customer’s central profile stays private. No staff action grants permission to see it.

![Operator shows the scoped sharing case, three staff actions and no central profile details.](consent/operator.png)

**Add to this card only.** Staff enter details supplied directly for this card and day pass. They stay with the assignment in PassBook. Another card cannot use them.

**Reset consent check.** Offer one new choice. Only the customer can accept. If the request times out, the refusal remains.

**Skip for this person.** Waive this optional check for the day pass across Alex’s cards. No other membership, guest or mandatory check is affected.

[Staff choices](staff-exceptions.md) · [Limits and audit](consent-protocol.md)

## Bring a manager to the scanner

Use **Call manager** on the scanner or **Get help** in Lobby. The manager sees where to go. The call contains no details about Alex or the reason for the visit.

![Call claimed on the scanner.](consent/claimed.png) ![The manager asks for a fresh tap.](consent/mpresent.png) ![The on-device private staff sheet offers the three permitted choices.](consent/mchoice.png)

**At the device.** Choose **Use badge** on a staff scanner or open **Staff** in Lobby. The manager uses their badge and PIN, then asks Alex to tap again. The same three choices apply here and in Operator.

**Return to the visit.** Close staff access and clear the form. Only then hand back the device. Entry still has to pass the ordinary checks. Without privacy or a working connection, use the desk.

[Manager at the device](on-device-manager.md) · [Permissions](security.md)

## The photo from the last visit

Alex replaces a photo under Account. The new photo becomes current immediately for authorized readers. No supervisor has to approve an ordinary update.

![Synthetic operator screen showing the current portrait prominently, previous portraits beside it and expandable changed fields.](operator-history.png)

**At this branch.** Compare against the last successful entry here for this relationship. A declined tap or a visit to another location leaves that baseline alone. An authorized operator can enlarge an older photo or expand the group on a phone.

**Other changes.** Show the label **Name** until staff open it. Fetch only the history they may see. A change does not turn a self-entered value into verified identity evidence.

**What propagates.** Connected views refresh from the central profile. Previously issued files and disconnected readers can lag. Show the age of cached data or require a connection. Never show this history on a public gate display.

[Profile permissions](person-profile.md) · [Operator history](operator-history.md)

## Correcting protected details

Alex can set a birth date once. Later changes require verified evidence and an authorized PassBook administrator. A gym that needs an age threshold can receive just the answer.

![Administrator-only document workflow. Barcode and passport text supply candidate fields. Supported passport chips add issuer checks before a human decision.](guide/proofing.svg)

**Use a separate action.** A trained administrator opens **Verify ID** for the specific account. The phone processes the document locally. Only the requested candidate fields and evidence reach the protected case. Keep images, raw barcode text and passport data out of ordinary scans and logs.

**Read and verify separately.** A passport’s two standardized lines make targeted optical recognition practical. Check digits help catch mistakes. Authenticating chip data also requires trusted issuer certificates and lawful access to trust updates. Staff still compare the person and document.

**Estimated effort.** Allow 11–20 engineer-weeks for the case, initial optical formats and pilot, plus 8–14 for a limited chip program. Credentials from unsupported issuers go to trained manual review.

[Document checks and estimates](document-check.md) · [Identity evidence](identity.md)

## The PassBook card

Dark stock signifies a registered card. It can keep the owner’s identity private. These three editions use the same technology and reverse.

![Standard. Open mark and word on ink.](cards/standard.svg) ![Buddy sits on a dark edge above the wordmark.](cards/buddy.svg)

![Launch day. Overlapping character stickers framing an upright central wordmark and a level lower-right label.](cards/launch.svg) ![Shared reverse with E3, return and suspension instructions.](cards/reverse.svg)

**Standard and Buddy.** Choose a simple wordmark or give the character the whole front. A change of name, photo or membership needs no reprint.

**Launch day.** Twenty-one Buddies pile up like stickers on a laptop. Some hang upside down. Others wave or look around the edge.

[All card designs](card-art.md) · [Issuance](enrollment.md)

## Photo ID or bearer ticket

The dark cards on the left identify registered members. The light tickets on the right admit the bearer. The reader always checks the current assignment.

![PassBook registered portrait ID.](cards/personal.png) ![Open house, a bearer ticket without a name.](cards/ticket.png)

![Northline Ice Club member with a photo and expiry.](cards/club-id.png) ![Northline bearer ticket, Lower F12, for one admission.](cards/game.png)

**The club.** Northline uses the ID card and event ticket blueprints. Members can authorize a printed photo. Anyone can see the printed photo. Replace the card if the issuer requires it to match a new portrait.

**The guest.** Lower F12 admits one bearer. No account is required. The ticket reveals neither the buyer nor a second seat. A lost ticket needs separate proof of purchase under the issuer’s policy.

[Blueprints and custody](physical-identity.md) · [Issuance and loss](enrollment.md)

## One mark for a tap

E3 Notch is the only PassBook identifier on the standard partner edition. It can stand alone on plain stock. A partner can also choose a co-branded back.

![Unlettered registered card in dark ink.](cards/mark-dark.svg) ![Unlettered temporary card on light stock.](cards/mark-light.svg)

![Club-only reverse, paired with the E3 front.](cards/club-back.svg) ![Optional co-branded club reverse with a separate PassBook account panel.](cards/club-credit.svg)

**What E3 means.** Hold the card to a compatible reader. One ink works on both colors. The mark says nothing about payment acceptance, chip security or who can get through a door.

**At issue.** Supply accessible terms, expiry and recovery details separately. Keep issuer-only stock free of platform names and URLs on both faces. Check the finished print and antenna together.

[E3 and the separate Corner and Buddy studies](nfc-symbols.md) · [Physical proofs](card-art.md)

## A member brings two guests

Alex chooses **Member + 2 guests**. The gym includes one unused guest visit this month. Alex also holds a separate guest pass.

![Staff review after Alex confirms. Membership, one included guest visit and guest pass G appear together.](guide/party-review.png) ![Staff receive the successful result for Alex and both guests after the transaction commits.](guide/party-done.png)

**Confirm the plan once.** Alex approves the benefits privately. Staff see the proposed review and result in the scanner’s existing sheet. The authority reserves three places and records three individual visits in one transaction. If only two spaces remain, it spends nothing. A smaller group requires a new choice.

**Keep each entry separate.** Three people can pass, leave or return under their own rules. If Alex is already inside, count only the arriving guests. A second read of the original transaction never adds another person.

**A normal tap admits one.** Check all qualifying benefits, even the fifth, ninth or later. Prefer included coverage. Incomplete results cannot justify using a paid ticket.

[Membership rules](party-admission.md) · [Tickets and capacity](events.md)

## A fast lane at the rink

Prepare the event, authorized reader and benefit index before doors open. Target 250 milliseconds from detection to recorded admission for 95% of ordinary single-person taps at dedicated readers.

![One lane from detecting a card to recording the right, then observing actual passage. The member and gate can proceed only once authorized.](guide/lane.svg)

![Proposed p95 timeline from detection, with removal at 100 ms, proof at 200 ms and a recorded decision at 250 ms.](guide/timing.svg)

**Wait for green.** The removal cue lets the visitor put the card away. The gate waits for successful verification and a recorded decision. These are design targets. They still need hardware measurements.

**Size the whole entrance.** Time actual passages, screening and failed reads. Under the illustrative 20,000-person arrival profile, even a two-second headway needs 64 active points at peak. A lower permitted rate can require many more. Staff exceptions separately.

[Venue sizing and assumptions](venue-speed.md) · [Performance targets](performance.md)

## What fits on a small tag

A Basic tag can identify a record without storing a single pass. A signed addition can carry useful offline terms. A TrueTag can also authenticate changing data.

![NTAG213. One signed entry, the current link and framing fill all 144 usable bytes on the example factory layout.](layers-basic.svg)

![NTAG 424 DNA. The dynamic URL occupies 87 bytes. Optional file 03 can separately hold up to six compact signed entries.](layers-truetag.svg)

**Different kinds of trust.** A check digit catches mistakes. An issuer signature verifies the contents even with a public format. A copied static record can still verify. A live TrueTag check also needs a verifier with the right keys and counter history.

**Choose the layout at issue.** Keep shared cards on the short dynamic path. Reserve the extra file for opt-in, single-issuer stock. Readers need current policy, keys, revocations and time even when they can omit a personal roster.

[Signed record example](offline-tags.md) · [Credential profiles](credential-profiles.md)

## When the internet fails

The key questions are whether the reader can verify the credential here and whether it has the authority to change anything.

![Three connectivity models. Connected service, coordinated local venue and isolated readers with separate allocations. The same right is never delegated twice.](guide/connectivity.svg)

**Connected.** A shared TrueTag needs PassBook’s verifier. The admission decision can still belong to a local venue. Losing internet breaks that proof path even if the local network stays healthy.

**Venue network.** A prepared local service can run gates together with independently verifiable credentials. It must already control the relevant inventory and capacity. Plan an alternate credential before an outage.

**Isolated.** A signed list can confirm eligibility within its validity period. Two copies cannot guarantee one redemption. Reserve distinct tickets for each reader. A capacity limit also requires a separate allocation of places. Otherwise refuse.

[Offline capability matrix](offline-architecture.md) · [Recovery tests](testing.md)

## Fifty dollars, counted once

Alex moves $30 of a $50 balance to the venue before an outage. That leaves $20 available online. All tills must reach the same local service to use the reserved funds.

![The venue spends 12.50 out of 30. After synchronization the full refund brings the online balance to 32.50, with 17.50 at the venue.](guide/value.svg)

**One purchase.** Alex approves $12.50 privately. The first till loses the response and retrieves the same receipt. A second till sees $17.50 remaining. A till cut off from the venue cannot spend it.

**After the refund.** The online balance is $32.50. The remaining $17.50 becomes available online only when the venue closes its allocation. Replacing the card cannot create more money.

**A saved bank card is different.** Require separate approval and processor authorization. An offline reference offers no guarantee.

[Ledger and receipts](stored-value.md) · [Linked payments](payments.md)

## From purchase to replacement

Start with the devices already on hand. The options below show public hardware prices before delivery, tax, secure setup and labor. Choose one total.

![Additional hardware ranges from existing equipment at zero dollars through the second reader option at seventy-nine dollars.](guide/budget.svg)

**Issue.** Commission each TrueTag at a trusted station. Verify the keys and message before handover. A customer can link a prepared card with a supported phone.

**Replace.** Suspend the old assignment, verify the holder and review the new card’s permissions. Never copy card-only details or duplicate a spending allocation.

**On hold.** Java Card, DESFire EV3 and combined cards have separate technical studies. The account, consent and entry design needs none of them.

[Supply](procurement.md) · [Cost model](costs.md) · [Roadmap](migration.md) · [Held studies](hardware-hold.md)
