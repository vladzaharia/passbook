# Physical credentials

**Design and architecture**

![Launch day edition with the PassBook wordmark framed by dark-mode Buddy stickers.](cards/launch.svg)

One card for everyday visits. Each organization controls its own benefits. Each tap has a specific purpose.

PassBook · Proposed architecture · 26 December 2026

## One tap, one decision

**Start with a publicly sold NTAG 424 DNA card.** A person can use it for a rink membership, tickets and gym visits. PassBook calls this type of secure tag a TrueTag.

![The reader requests admission. A central verifier authenticates the tag. The assigned admission service checks benefits and capacity and records one result.](guide/decision.svg)

**The card supplies evidence.** A reader sends sealed evidence to the assigned service. The PassBook verifier authenticates the changing message, checks that its counter advanced and returns a reference valid for this organization and request. The tag alone cannot identify the person holding it.

**The venue decides.** The service that owns this admission checks the right, prior use and capacity together. A retry returns the same decision. Opening a barrier and observing someone walk through are separate steps.

**What changes.** Existing TrueTags belong to one organization. The shared issuer and its private verification service are proposed additions to the current scanner and pass platform.

[Production architecture](architecture.md) · [Public stock and custody](public-supply.md)

## Four organizations, one account

Alex links a card to a PassBook account. Each participating organization sees a different reference. The rink can revoke Alex’s staff access without affecting the gym.

![Private account and carrier inventory linked to separate rink, gym, transit and convention credentials, with distinct products in each.](guide/issuers.svg)

**The purpose narrows the search.** At public skating, the season membership covers entry. At the hockey game, Alex chooses one or both seats. At equipment rental, staff confirm the skates and the ten-use package drops to nine.

**The issuer sets the rules.** A monthly transit product, a locker lease and restricted doors need their own operator’s approval and compatible hardware. Use a separate credential wherever the shared card provides too little proof.

**Privacy has limits.** The central verifier can observe participating sites. A fixed radio identifier can be seen by nearby readers. Offer separate media when that exposure matters.

[Ownership](domain-model.md) · [All four organizations in detail](credential-selection.md)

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

## One scanner for five card types

A staff member selects the event, location or action. The reader chooses a permitted route. The operator never needs to know the chip model.

![The familiar ready view from the scanner gallery.](guide/ready.png) ![The familiar compact admission result.](guide/result.png) ![The private pass inspector with the proposed comparison.](guide/inspector.png)

**Phones first.** Use built-in foreground NFC on iPhone and Android. Check what the operating system selected before probing. Keep barcode, QR and supported Wallet flows available. An unqualified route stays disabled.

**At a desk.** The owned ACR1555U can transport contactless commands over USB. A trusted local service handles the reader. Web pages can request only approved actions. Add a full-size contact reader for contact administration.

**When to retap.** Ask for a second hold if switching requires a reset, new approval or a protected write. An invalid secure proof ends that attempt. Never retry the same card as an identifier-only tag.

[Reader architecture](reader-architecture.md) · [iOS](ios.md) · [Android](android.md) · [Desktop](desktop.md)

## What fits on a small tag

A Basic tag can identify a record without storing a single pass. A signed addition can carry useful offline terms. A TrueTag can also authenticate changing data.

![NTAG213. One signed entry, the current link and framing fill all 144 usable bytes on the example factory layout.](layers-basic.svg)

![NTAG 424 DNA. The dynamic URL occupies 87 bytes. Optional file 03 can separately hold up to six compact signed entries.](layers-truetag.svg)

**Different kinds of trust.** A check digit catches mistakes. An issuer signature verifies the contents even with a public format. A copied static record can still verify. A live TrueTag check also needs a verifier with the right keys and counter history.

**Choose the layout at issue.** Keep shared cards on the short dynamic path. Reserve the extra file for opt-in, single-issuer stock. Readers need current policy, keys, revocations and time even when they can omit a personal roster.

[Signed record example](offline-tags.md) · [Credential profiles](credential-profiles.md)

## When the card needs to do more

A programmable Java Card can answer a challenge for one issuer. DESFire has built-in operations for protected files, counters and service units.

![Bounded Java Card design. Eight audiences, sixteen offline rights and two journals, plus the upgrade reserve, require 158 KiB.](layers-java.svg)

![DESFire EV3 8K design. Two read-only applications and one mutable application use a projected 4,848 bytes including system reserve.](layers-desfire.svg)

**Choose Java Card** for scoped challenges and independently issued rights. Test the retail J3R180 with one presentation applet. The bounded profile excludes a financial purse. Verify usable memory and installation rights.

**Choose DESFire** for a cooperative operator with compatible controllers, keys and licensed support. Each application controls its own files. A trusted terminal still enforces the rules. Both charts show planning budgets.

[Java Card](java-card.md) · [DESFire](desfire.md) · [Applet boundaries](applet-architecture.md)

## Two environments, separate keys

A card can support contact and contactless communication while running just one system. A combined card also offers a separate native DESFire environment.

![Two independent capacity budgets for a proposed combined build. Java uses 212 of 256 KiB including reserve, native applications use 4,848 of 8,192 bytes.](layers-dual.svg)

**A reader selects one side.** At the gym entrance it might use a Java Card application. At a locker it might use a native application. Inventory connects those two credentials to the same physical card. Neither side inherits the other’s keys or proof.

**No shared debit.** Do not split one purchase across the two environments. A power loss between writes can leave only one side changed. Keep one spending authority per allocation.

**No proven retail build yet.** The J3R452 EV3C development card is useful for routing experiments. Its advertised free Java space is below the proposed core alone. Until the full configuration is proven, use separate media where necessary.

[Combined configurations](dual-card.md) · [Platform evidence](silicon.md)

## When the internet fails

The key questions are whether the reader can verify the credential here and whether it has the authority to change anything.

![Three connectivity models. Connected service, coordinated local venue and isolated readers with separate allocations. The same right is never delegated twice.](guide/connectivity.svg)

**Connected.** A shared TrueTag needs PassBook’s verifier. The admission decision can still belong to a local venue. Losing internet breaks that proof path even if the local network stays healthy.

**Venue network.** A prepared local service can run gates together with independently verifiable credentials. It must already control the relevant inventory and capacity. Plan an alternate credential before an outage.

**Isolated.** A signed list can confirm eligibility within its validity period. Two copies cannot guarantee one redemption. Reserve tickets for each reader or consume them on a qualified secure card. A capacity limit also requires a separate allocation of places. Otherwise refuse.

[Offline capability matrix](offline-architecture.md) · [Recovery tests](testing.md)

## Access and travel

A staff door, a gym locker and a transit validator can share a carrier only when the responsible operators support its credentials.

![Access sequence from credential to protected controller and lock, and transit sequence from validator to journey record and fare service.](guide/site.svg)

**A staff entrance.** The reader checks the requested application. The protected controller evaluates the role, schedule and door. It releases the lock under local safety rules and records passage separately. A customer membership cannot unlock a staff door.

**A locker or hotel room.** Give the local controller a narrowly scoped lease with an end time. Expiry, return and replacement have to reach the actual verifier. A remote revocation cannot instantly disable an isolated lock.

**A trip.** Check the monthly pass and concession first. Record tap-in and tap-out where needed. The operator prices uncovered travel, applies transfers and caps, and handles missing taps. Joining a public network requires operator cooperation.

[Access control](access-control.md) · [Transit](transit.md)

## Fifty dollars, counted once

For offline purchases, reserve the money before the card goes offline. The example uses a separately qualified electronic purse. An ordinary TrueTag cannot enforce this debit.

![The fifty-dollar balance splits into twenty online and thirty delegated. An offline purchase of twelve fifty leaves seventeen fifty delegated. After refund the online share is thirty-two fifty.](guide/value.svg)

**A response goes missing.** The card committed the $12.50 sale. Recover the original receipt before handing over the purchase. A second disconnected till sees $17.50 and refuses a $20 request.

**Synchronize and refund.** One valid receipt moves $12.50 from delegated funds to the merchant payable. A full refund before payout moves it to the customer’s online funds. Replaying the receipt posts nothing.

**The card is lost.** The replacement can access $32.50 online. Keep $17.50 reserved until the old spending authority is demonstrably closed. Recovery alone cannot create another spendable copy.

[All twelve ledger states](stored-value.md) · [Limits and regulation](compliance.md)

## Paying with a saved card

PassBook can represent a saved payment method through an agreement with a participating merchant. The plastic card carries no bank number.

![Merchant quote leads to an authenticated purchase decision, a merchant-scoped processor authorization and later settlement. Offline choices are separate.](guide/payment.svg)

**At concessions.** Show the seller, amount and selected method. The customer confirms through a trusted channel. For an ordinary sale, wait for successful payment capture before handing over goods. A change of payment method requires fresh approval.

**Offline.** Prefer prepaid funds. For separately approved merchant credit, reserve the limit and confirm terms. Show **USD 8.00 owed to Ice Rink A · collection later** and **Accepted at merchant risk · collection pending**. The bank has given no approval.

**At other merchants.** A proprietary link cannot make this an ordinary bank card. Open-loop issuance, network approval and accepted terminal behavior are a separate undertaking.

[Linked purchases and collection](payments.md) · [Commercial gates](compliance.md)

## Signing stays personal

A membership scan must never reveal a personal certificate or sign a document. The holder starts a separate signing action on a device they trust.

![Separate enrollment, document preview, physical key and independent verification steps. Ordinary admission has no route to the signing key.](guide/signing.svg)

**Practical first choice.** A personal USB-C signing token such as the YubiKey 5C NFC can hold a non-exportable key. Enroll a certificate that the recipient accepts. Keep a separate login recovery key. Losing the signer means revocation and a new key.

**Signing by phone.** Qualify authenticated SCP11b on the selected private token. Test NIST’s Virtual Contact Interface separately with its secure messaging and pairing policy. Both need PIN authorization and a fresh signature from slot 9C verified against the enrolled key.

**Future signatures.** Evaluate standardized ML-DSA signing separately. The necessary memory, mobile transport, certificates and verifier support must work together. No reviewed retail card combines every requested feature with independent issuance rights.

[Personal signing](signing.md) · [VCI](piv-vci.md) · [Post-quantum research](post-quantum.md)

## From purchase to replacement

Reuse the phones, computers and ACR1555U. Begin with public stock. Prices below cover the indicated hardware before tax, shipping, labor or services.

![Hardware totals. Eight dollars buys ten secure blanks. Eleven includes Basic stock. Seventy-nine adds another RF station. Two development benches across the profiles total two hundred sixty-seven.](guide/budget.svg)

**1 · Commission.** Verify supply rights. Secure each TrueTag at a supervised station. Verify the new keys and message. Quarantine an interrupted job.

**2 · Hand over.** Staff can deliver one bearer ticket without an account. For registered stock, sign in, prove handover and tap. After verified replacement, restore available online funds and keep outstanding offline allocations reserved.

**3 · Prove the service.** Test a guest transaction with one place left, measure the lane with real readers, disconnect it and verify recovery. Qualify each specialized application separately. These are design proofs. No hardware was tested or purchased.

[Supply](procurement.md) · [Costs](costs.md) · [Acceptance](testing.md) · [Roadmap](migration.md)
