# A previous decline at the desk

**Required checks only.** A declined optional request never creates a desk case, calls a manager or needs a staff reset. When the same required check is needed again, show **Please see the desk** immediately. Do not ask again at the gate, in the kiosk, by email or in the account. Only authorized staff decide whether to add details for this card, reopen the question, or skip the check for this person. None of those actions records customer consent.

![Arc Fitness in the Operator workspace. The private record shows Sharing declined, Card 4821, the requested outputs and the three staff choices. No name or portrait appears on the referral.](consent/operator.png)

The next tap resolves the same staff case. An organization with no eligible staff on duty gets a neutral referral. Never substitute a manager's general admission override. On a small screen reuse the full-height record layout of `src/web/scan/operator/workspace/compact.css` for a private case. Suppress the search pane and its inputs until Back. Keep the existing scrollable record body, make every action reachable and bring the focused field above the keyboard.

## The staff decision

Staff identify the issued pass and ask for a fresh presentation at a paired desk or with a [manager attending the original device](on-device-manager.md). The examples use a physical card. Verify the right to act for this beneficiary to the level the local policy requires. A Basic tag needs independent evidence before recording a personal detail or exception. A case reference only locates the check. It does not prove identity. A front desk cannot discover global information by typing in a card number.

**No physical card.** A pass presented through a qualifying digital channel can support reset or skip under the same checks. At a private desk an independently authenticated beneficiary may instead approve a single, attended [handoff](consent-protocol.md) for that case. Keep the invitation bound to the proven presentation. Suppress **Add to this card only** without a present, active physical assignment. A screenshot, printed code, entered name or account lookup cannot stand in for proof.

| Staff action | Scope | What changes | What remains true |
| --- | --- | --- | --- |
| **Add to this card only** | This organization's permitted check, this issued pass and beneficiary, this assignment and binding generation | Create a private, manually supplied set of facts. The check may use those facts on this card until expiry. | No copy of Person, no grant, no tag rewrite. Other cards still refer to staff. |
| **Reset consent check** | This pass on the proven presentation, current terms and one new customer decision | Staff create one new attempt, normally for handoff now. A choice can also finish through the authenticated online account. | The original refusal remains in the receipt history. Only the customer can accept. |
| **Skip for this person** | This organization's exact check for this beneficiary and issued pass across eligible presentations | Record a time-bounded exception. Skip evaluating the requested profile information for this purpose. | No personal data is read, inferred, populated or shared. Other requirements, purposes and organizations remain in force. |

Keep cancellation available. When none of the alternatives is allowed or the customer prefers to stop, leave the check unresolved. Do not turn a failed admission into a durable blacklist.

### Add to this card only

![Staff entry for Card 4821 in the existing record. The example is shown after typing the customer's answers.](consent/entry.png)

1. Start empty. Staff explain the recipient, use, lifetime and separate storage to the customer. Record data volunteered directly or an independently permitted local check. If local collection itself requires consent, obtain and record it separately. A staff member cannot make that choice for the customer.
2. Offer only the permitted manual outputs. For the Arc day pass these are a name, one fixed age band and a locality. Never prefill from Person after refusal. Never ask for a full address to save a city, or DOB to save an age band. A typed band is unverified. Do not manufacture an identity, qualification or verified date.
3. Show the card label and expiry. **Save for card 4821** limits use to the active assignment. The sample day pass ends at 10 pm Pacific time on December 26. Recheck the active, physically presented assignment and binding at commit. Use the same proof class as enrollment, including any additional check required for Basic. A different card or a changed assignment clears the draft. On success re-evaluate the local check and then the ordinary entry rules.
4. Store ciphertext against an organization-scoped alias of the assignment. **Card only** means the details are usable only through this specific active card for the selected pass and beneficiary. Do not put personal data in a UID index, writable NDEF, SUN URL, signed offline hint, template personalization, other organization or shared Person field. Central storage enables expiry and correction without exposing information to anyone who can read the plastic.
5. Never merge this local set with refused central fields to fill gaps. An incomplete, expired, contested or insufficiently proven set returns to the desk. If the holder wants live updates later, a new staff reset and customer choice can supersede the local set. Keep only the lawful minimum record of its use.

### Reset consent check

![Operator confirmation for a request to reconsider. The reason is recorded. Nothing is shared by the reset.](consent/reset.png)

Issue a fresh, single-use invitation for the exact request terms only after a staff decision. Require an attended interaction and a reason such as a mistaken tap or a customer who wants to reconsider. Keep this action out of bulk tools and automated retries. An accidental duplicate reset returns the same invitation. Enforce one open invitation and a staff rate limit. Escalate repeated resets by the same employee or against the same person for review.

The customer sees the ordinary [choice](customer-consent.md). A new authenticated acceptance grants only that scope. A second decline, expiry, cancellation or loss of the interaction leaves the block in place. A new invitation does not clear the refusal on other cards. A one-time acceptance closes only that visit, then the prior suppression resumes for later checks. For continuing service obtain an explicitly standing grant or choose another permitted alternative.

### Skip for this person

![A named staff member chooses the reason and confirms the end of the exception for the day pass.](consent/skip.png)

For a day pass the default end is the end of that pass. For a membership use the earlier of its current paid-through date and the organization's approved exception cap. Display the actual scope and end before confirmation. No open-ended or all-organizations selection. Multiple cards of the same beneficiary can now satisfy this check without another question. A guest, another membership or the next holder of a transferred card gets no exception.

Staff can skip an organization's waivable requirement. A skip cannot satisfy a statutory proof, safety condition, mandatory waiver, revoked pass, ticket redemption, zone, capacity or payment instruction. If a separate verified procedure is permissible, record its evidence through its own service. A skip has neither an attribute value nor verified status. Do not present “age verified” just because a membership desk waived a profile field.

## What the customer sees

![After a decline the card page shows At the desk instead of another request.](consent/after.png)

![The private card-only entry lists the source, values, purpose, end and correction option.](consent/local.png) ![Private operator actions in the compact record layout.](consent/compact.png) ![Compact Operator with synthetic manual answers.](consent/entry-mobile.png)

*Left, the signed-in holder. Center and right, authenticated staff. These views are never mirrored to one another.*

The owner can inspect the receipt, see a card-specific fact where legally available, request correction, challenge a staff action or stop using the card. A skip appears as **Check skipped by staff**, with expiry and scope. A reset appears under **Requested** until answered or expired. Neither becomes a green permission. Avoid personal values or the reason in push notifications, queue payloads or support codes.

## Scope examples

Alex has Launch day 4821 and a second registered card 6672, one Arc day pass and a Northside membership. Arc's required request was declined in the account. Apply each row independently from that starting state.

| Event | 4821 at Arc | 6672 at Arc | Other contexts |
| --- | --- | --- | --- |
| Try again, change gate, refresh the request ID or use the account | Desk, no new question | Desk, no new question | Northside is unaffected |
| Staff enter the three permitted answers on 4821 | Use that local set if policy permits | Desk | No change to the profile, pass data or guest |
| Staff reset on 4821 | One new invitation | Desk | Old receipt remains |
| Staff skip for Alex's day pass | Check waived | Same check waived | Still check Alex's ticket and any guest separately |
| Customer edits their photo or name | Manual record does not follow | No new release | Subscribed Northside staff see the new revision immediately |
| Lose 4821, reissue 9903 | Old card disabled. No local information migrates. | Current card unchanged | A prior refusal still protects the person. A current person-level exception applies only if the same pass and beneficiary assignment continue. |
| Transfer or terminate the pass | End all dependent manual records and invitations | End rights to the transferred pass | Recipient starts with independent terms and no previous holder data |

An authenticated refusal follows the beneficiary, recipient and stable purpose of the check. It survives cosmetic changes, new request IDs, alternate presentations, issuer card replacement and policy revisions. A materially different purpose needs independent authorization. Do not relabel a refused purpose to ask again. A decline without authenticated subject proof closes every pending invitation for that presentation and creates only a bounded desk referral for the observed presentation only. Reject a delayed acceptance for the closed attempt. Leave other cards and independent permissions untouched. Require holder or independent attended confirmation before extending that decision to a person's other cards. Never let anonymous input write a global refusal.

## Concurrent staff and failures

- Require a named staff session with explicit desk permission for each choice, the paired location, current policy and an unexpired presentation. Offer only permitted actions. Require fresh step-up for skip and reset. A guest kiosk session, display, unstaffed reader, organization API key or support impersonation session cannot resolve a case. A manager on the same hardware must authenticate separately for this operation.
- One decision wins by comparison of the case revision, related membership, assignment, policy and staff epochs. A losing operator sees **Already handled. Refresh the record.** Do not submit a different action on timeout. Query the same operation.
- A subsequent change is a new audited action on the new revision. Suspend conflicting local sets and skips before a reset. A skip supersedes use of card facts for this check. A later manual resolution explicitly ends any overlapping waiver, with a warning for other cards. No hidden fallback to stale facts.
- No offline reset, manual persistence, cross-card skip or fresh disclosure in the active design. A venue without the current authority must not clear a refusal. Offer a separate lawfully permitted, non-profile check only if the service has independent admission authority. Never store a draft in an offline scan queue.
- Default local fact expiry is the earliest of the displayed end, program expiry, policy limit, binding or assignment closure. Revoke on evidence dispute, assignment suspension, owner change or requested removal. Erase encrypted content after purpose expiry subject to an approved retention schedule. Keep decision metadata, subject to a separate limit, without the field values. See [protocol and tests](consent-protocol.md).
