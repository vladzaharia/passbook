# Stored value, allocations and settlement

**Decision.** Use an account-based double-entry ledger for the program's liability. Use the cloud by default. A venue without internet may spend a fully reserved allocation through **one reachable local writer**. Several devices can use the remaining online amount. A Basic or TrueTag card carries no spend authority, amount, reserve or refund. Hold Java Card, standalone DESFire EV3, dual cards and all card purses for separate assessment. No launch gate depends on them.

## Reuse boundary and alternatives

| Mechanism | Suitable role | Constraint |
| ---|---|---|
| `src/worker/modules/scan/effects-value.ts:valueEffect` and `act-value.ts:commitValue` | Stamps, rentals, rides without cash value, punch cards and template counters | Even a currency-shaped personalization value lacks balanced entries, holds, asset backing, settlement and dispute history. Disable legacy value mutations for any projection of a financial account. |
| `modules/billing/repo-credit-ledger.ts:reserveCredits` and `repo-credits.ts:insertCredit` | Understand idempotent credit applications and outbox patterns | `0467_billing_provider.sql` and `0529_billing_collection.sql` concern organization bills. No customer balance there. AI credits also have no consumer funding role. |
| Single central ledger | Default for multi-device use, loss, refunds, shared programs and reporting | Unavailable offline without prior delegation |
| Venue allocation | Preferred for a connected venue without Internet | Requires exclusive local authority, durable storage and unused funds stranded until close |
| Signed allowance copied to readers | Proof of a limit | Copies do not count down together. Only use with one exclusive writer or disjoint per-reader limits. |
| Java Card purse, held | Bounded isolated spend with hard balance and recoverable receipts | Separate package, keys, financial approval and testing. Finite recovery log and uncertain residual on loss. |
| DESFire Value with transaction MAC, held | Established operator products with secured terminals, or nonfinancial service counters | Fixed file semantics, symmetric trust and receipt history limits. [The proposed DESFire application](desfire.md) is insufficient for a general merchant purse. |

Keep regulated currency programs disabled until the [responsible operator and terms](compliance.md) are approved. The design assumes an approved program operator, custodian and settlement bank. PassBook can integrate an operator's existing ledger through the same port if it provides the required invariants. Never keep a second editable copy.

## Books and account rules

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
- The usable online amount is the posted credit balance of the available liability. Held and delegated amounts moved to other accounts have **already** been deducted. The venue’s unspent amount is a sub-balance within the delegated reserve. Never add both to the total. Display stale reserve as “awaiting sync”, with a timestamp. Never call it currently spendable online.
- The posting service enforces account ownership, currency, status, balance floor, spend velocity, active reservation, original sale, applicable refund ceiling, merchant limits and unique business reference in one serializable transaction. Lock accounts in deterministic order. Add immutable lines, update projections and the outbox together. Retry a serialization failure with the original reference. Recompute and compare projections continuously. [Immutable transfers](https://docs.tigerbeetle.com/reference/transfer/) and [two-phase reservations](https://docs.tigerbeetle.com/coding/two-phase-transfers/) are useful design precedents. The proposed [database](database.md) uses dedicated transactional storage for the financial owner.

## Posting instructions

Each row describes an atomic set of lines. Amounts are positive. References point to the original journal, authorization and actor. Neither refund nor reversal edits a prior line.

| Operation | Debit | Credit | Release condition |
| --- | --- | --- | --- |
| Cleared load | Cash or confirmed processor receivable | Available holder liability | Verified funded load. A pending method setup, authorization or soft promise cannot create offline value. |
| Provider settlement | Cash and separately booked fees | Processor clearing at gross | Match provider balance transaction and payout. Avoid deducting a fee twice. |
| Reserve an online purchase | Available | Held | Exact authorized amount, deadline and merchant |
| Capture a hold | Held | Merchant payable, plus any signed fee split | Unique sale. Return unused hold to available. Resolve ambiguous captures before expiring anything. |
| Cancel confirmed unused hold | Held | Available | Single release linked to the reservation |
| Delegate offline | Available | Dedicated delegated reserve | Exclusively assigned venue generation, pending activation included |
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

## Cloud purchase and venue allocation

**Purchase authority.** A deliberate Basic presentation may locate a proposed wallet. The cloud can verify a shared TrueTag’s dynamic read. Neither proves the buyer authorized an order. Issue a unique, short-lived challenge bound to the immutable sale. The buyer verifies the seller, amount, currency and selected account on their own authenticated device and confirms that order. Check that the approving wallet principal controls that account. A mismatched lookup fails. Consume the approval and post the sale once. No Person fields are needed. [Customer consent](customer-consent.md) and its [disclosure protocol](consent-protocol.md) cannot release funds. A previously declined mandatory disclosure goes to the private desk without a repeat prompt or payment. No staff waiver can satisfy a legal proof requirement. No new disclosure grant can be created offline.

**Venue without internet.** Before disconnection, reserve cleared funds under [one venue generation](offline-architecture.md). Provision the site with the scoped wallet alias, approved holder-device public key, issuer-signed authority, merchant set, currency, per-sale and total limits, revocation epoch and expiry. Activate once against durable site storage. Require the same freeze and proof of closure for a delivered grant even after a lost activation reply. Example ceilings are four hours, USD 30 total and USD 15 per sale. Disable offline purchases unless the program has approved the hardware, liability, authentication client and recovery rules.

1. A Basic list can locate the allocation. A dedicated TrueTag needs the qualified local verifier. Shared TrueTags need the central verifier, so during an outage offer a **separate** customer-device purchase from the outset. Never reinterpret a failed tag read. For a separate device-only order, scan a venue-specific lookup code from the enrolled buyer’s client first. Resolve its allocation locally. This code cannot authorize a debit.
2. Assign the merchant order namespace to this site and generation before isolation. Every online checkout, other venue and retry must observe the same fence until verified closure, including when another payment channel is requested. Use a purpose-specific key provisioned in the buyer’s client during online enrollment. The site signs a short-lived checkout request containing the site and merchant, terminal, allocation ID and generation, order ID and line-item digest, currency, amount, unique challenge and expiry. Present it as a QR on the terminal. Include the canonical, bounded line items in the signed envelope when they fit, otherwise transfer them by an authenticated local channel bound to the challenge. Verify their digest, quantities, adjustments, currency and total on the buyer’s device before displaying and signing. If unavailable, refuse. An enrolled customer client with a current cached site trust policy verifies the request, shows the order, requires local user verification and returns a signed approval over the exact request and scoped alias as a second QR. Use [COSE Sign1](https://www.rfc-editor.org/rfc/rfc9052.html#section-4.2) with separate device and site keys and distinct message types. Neither QR carries a spendable balance or reusable authorization. This proposed client requires enrollment online. Without trusted time, a matching key, current authority or confirmation, stop.
3. The site verifies the approval, terminal, limits and unspent reserve. In one durable transaction claim the challenge and order digest, decrement the local allocation, advance its sequence and save the result and export receipt. The till persists intent first and recovers the same result by order ID. Keep delivery evidence separate. A terminal isolated from the site can neither approve nor fulfill an unknown sale. Only the site can debit that reserve. Any till must submit to that writer.
4. Upload contiguous receipts under the allocation generation. Reconcile, freeze the writer and prove its final sequence and balance before releasing unused funds. A missing writer strands the unproved amount even after expiry. A missing lookup card does not strand funds once the writer closes.

### USD 50 with a venue writer

Amounts in cents. Cash stays at 5000. The cloud columns show liabilities after each action. Local remaining is shown for information and must never be added to them. The example assumes a reviewed prepaid account, a LAN connecting both tills to the site and no other sales.

| Action | New posting or local outcome | Online | Reserve | Payable | Local remaining |
| --- | --- | ---: | ---: | ---: | ---: |
| Load | Debit cash, credit available 5000 | 5000 | 0 | 0 | — |
| Reserve then activate once | Debit available, credit delegated 3000. Activation adds no posting. | 2000 | 3000 | 0 | 3000 |
| Internet down, till A sells for 1250 | Site commits sequence 1, reply lost. No delivery yet. | 2000 | 3000 | 0 | 1750 |
| Recover | A queries the original order and delivers once after authenticated confirmation | 2000 | 3000 | 0 | 1750 |
| Till B asks for 2000 | Site refuses on both the remaining amount and sale cap. If B also loses the LAN, even 100 is refused. | 2000 | 3000 | 0 | 1750 |
| Reconnect and import | Debit delegated, credit merchant payable 1250. Lost acknowledgment replays the same receipt once without another entry. | 2000 | 1750 | 1250 | 1750 |
| Full refund before payout | Debit merchant payable, credit available 1250 against the original sale | 3250 | 1750 | 0 | 1750 |
| Lost card, replacement | Revoke old binding, alert site and bind the replacement following recovery. No new funds or duplicated allocation. | 3250 | 1750 | 0 | 1750 |
| Site frozen and fully reconciled | Debit delegated, credit available 1750. No need to recover the tag. | 5000 | 0 | 0 | 0 |

After the local sale the holder has 3750 unspent. The merchant has a 1250 claim against the operator that remains in the reserve until import. If another purchase for 1000 reaches till B while connected to the venue, require a fresh approval and commit sequence 2 leaving 750. An upload of sequence 2 waits for 1. That alternative is outside the table.

## Held alternative — offline card purse protocol

Use the [separate purse](applet-architecture.md) with its own terminal trust root. For this alternative allow one current allocation per instance. Example starting limits are USD 30 per purse, USD 15 per sale, 16 unacknowledged receipts and a four-hour verifier window. Actual limits also include agreement, operator, funds, currency, device and legal rules. A passive card can enforce a numerical cap, counter, role and program. Its reader must enforce time and customer interaction. Disable a program that needs card-side time enforcement without reliable hardware.

1. Online, verify control of the wallet, merchant program and target purse key. Request 3,000 from a cleared 5,000 available. The ledger reserves first. An HSM authorizes a unique, expiring installation bound to the target credential, allocation, generation, amount, currency and terminal policy. Release an unactivated reservation only with proof that no deliverable authorization was released or that a protected cancellation durably advanced the target’s minimum accepted generation and closed all in-flight sessions. An empty slot read alone is insufficient.
2. A qualified station sends the signed ALLOCATE in a protected management session. The applet enforces increasing generations and an empty, settled slot. It commits the state and proves the result. A lost response triggers status and read-back. Never automatically issue a second load. When the reserve is active the cloud, phone and any DESFire application can spend none of those 3,000 units.
3. Show the amount, merchant, units and offline effect on a trusted display. Require affirmative confirmation or an active, specifically capped express policy. Record the purchase approval and bind the effect to the original terminal instruction. Use a terminal with independent display and input guarantees or a separately authenticated user client for higher-risk amounts. No approval by the staff web page alone.
4. Read authenticated current purse state. Compare expected allocation, merchant authorization, generation, counter, positive amount, currency, ceiling and cap. Persist intent then debit once, producing a recoverable [receipt](card-data-formats.md). Require proof of success before delivering the purchase. Only a correct status read can disambiguate a lost reply. No attempt at a second source.
5. Reader and card retain evidence until contiguous acknowledged import. A card can be carried to an authorized recovery terminal. A proof of debit without purchase or delivery evidence freezes the merchant payout for review. A debit without delivered goods is reversed through a compensating journal when confirmed. The purse never accepts an ordinary refund command.

### Worked USD example for the held card purse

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

## Product safeguards

Engage a regulated partner before opening acceptance across unrelated organizations, cash-out, P2P transfers or reload from credit. Preserve source restrictions across replacement. A promo expiry must not take paid principal with it. Apply unclaimed-property review before breakage and keep available balances accessible when a card expires. Where a statutory small-balance cash redemption cannot be honored with outstanding disconnected allocations, keep that gift program online or at a single capable venue. See [compliance](compliance.md).

Merchant settlement closes by book, merchant, cutoff and sequence range. Atomically claim each newly payable journal component once across all cutoff dates with its unique payout instruction, produce a gross/refund/fee/net statement, authorize payee changes separately and use an idempotent payout instruction. Pending bank responses freeze that instruction. Return, failure and dispute are new status events and compensating postings. Missing statements, nonzero trial balance, reserve shortfall or a forked receipt sequence stop affected settlement and raise an incident.
