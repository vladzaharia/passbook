# Customer consent on a scanner, kiosk and the web

**Proposed experience.** A customer can decide what to share at enrollment, at a staffed scanner, in Lobby or in their account. The same request has the same fields, recipient and effect in every place. An eligible tap with existing permission gets the ordinary verdict. A previous refusal goes straight to **Please see the desk**. Authorized staff can use the three [desk choices](staff-exceptions.md) at the counter or [call a manager to the same device](on-device-manager.md).

## The question

Arc Fitness needs a full name, age bracket and city for a local day pass. The operator selects the day pass. The account selects the facts. Staff cannot add more fields at the counter.

![Upright consent sheet for Arc Fitness. Full name, age range and city only. Equal Decline and Accept buttons.](consent/scanner.png) ![The same complete customer sheet rotated 180 degrees for someone standing across the counter.](consent/rotated.png)

*Left, hand over the device. Right, keep it on the counter facing the customer. The right-hand proof is shown from the operator's side.*

| On screen | Rule |
| --- | --- |
| Organization | Name and mark from verified configuration. Where a different organization will receive the data, name that recipient too. Never substitute a reader-supplied label. |
| Purpose | A specific use such as day pass eligibility. Give the audience and outcome. Do not bundle payment, admission, a waiver or marketing. |
| Details | One row per [output](profile-catalog.md). The public surface lists names, never current values or whether the account has them. Say **City only** or **Address**, **Age range**, **Age**, **21 or older** or **Date of birth** exactly as requested. |
| Duration | One display for this visit, or a concrete end date. A standing request must name future updates, any prior versions visible, stored copies, retention and offline access. Keep anything that will not fit legibly in the private review. |
| Decision | Equal **Decline** and **Accept** controls. No preselection, timer acceptance, default Return key, remembered positive choice for a different request or subsequent change of terms. |
| Consequence | “Desk staff can view all three once. If you decline, visit the desk.” Additional retention or legally required material gets its own clear notice before the decision. |

All three outputs in this example form the specified eligibility check. Reduce the set where the policy permits. A genuinely optional attribute starts off. Omitting it cannot prevent check-in. Show a separate optional purpose in the account. Never introduce an optional marketing request into a door queue. A previous decline on a required check routes to staff. Omit a declined optional output and continue the ordinary service. Do not consult unrelated decisions.

## Staffed scanner

1. An authenticated member of staff resolves the pass and purpose. If a private holder decision already covers them, proceed. A prior refusal of a required check goes to staff. For a new request choose **Show to customer** or **Across counter** before handing over. A local preference can remember orientation only.
2. Cover the whole workspace. Stop camera analysis, tag reading, wedge input, staff shortcuts, remote actions and any visible name, balance, recent scans, notifications or photo. Clear the previous customer's presentation. Show the verified request. An operator ID, previous scan receipt and membership number never appear on this surface.
3. Rotate the whole customer surface by 180° only in across-counter mode. Rotate the header, actions, pointer targets, focus outlines and any warning together. Keep the logical order and accessible names. Change orientation before input, cancel any in-flight pointer gesture and return focus to the title. Do not turn a device rotation or double tap into a decision.
4. **Accept** starts the bound holder check below. **Decline** releases nothing. **Back**, cancellation, timeout and leaving the app release nothing and create no affirmative decision. Clear the guest view. Require an authenticated staff return before exposing the private workspace.
5. Show a decision only for the same outstanding transaction. If admission still needs a card presentation, prompt for that card after the decision. Do not replay a cached dynamic read, spend a ticket or update the last-visit comparison on this step.

![A landscape handset keeps the recipient, purpose, outputs and both decisions visible.](consent/landscape.png)

Use an upright version, assisted reading or a private review on the customer's device for anyone who cannot reach or use the rotated controls. A separate mirrored customer display remains a status surface. It has no power to decide.

## Lobby kiosk

![Arc Fitness in Lobby, with the standard brand and Buddy beside the consent step, a Back action and two choices.](consent/kiosk.png)

The step lives between matching the specific pass and the protected action. Retain Lobby branding and navigation. Freeze other input, including a second customer's card. A Back action cancels this attempt without recording a refusal. After completion, return to the interrupted step if still valid. Otherwise clear the visit and start again. Do not show an approval badge, help PIN, login keyboard or administrative option to the customer.

![The neutral existing kiosk desk screen with no indication of the customer's choice.](consent/desk.png)

Use this same desk result on a refusal or matching prior decline of the required check. A device that cannot safely decide may also refer to the desk. Never show the reason to bystanders, the mirror, the activity rail or the next person. **Get help** can bring a [manager to this device](on-device-manager.md). **Done** returns to the empty home state. No “Admit anyway” on this path.

## Who may decide

The shared device can collect the customer's choice. A reader cannot prove control of the account by reporting a button press. A genuine TrueTag can also be carried by another person.

- **Private session.** A signed-in customer can authorize the exact request directly. For a new request at a counter, a short-lived QR or link opens that request after sign-in. The customer's device shows the verified venue, key terms and matching context. Confirm on that device, then return only success or referral to the shared surface. Never ask the holder to type their PassBook password or a staff PIN on the scanner.
- **Already verified customer session.** The two buttons can finish an eligible low-risk, one-time interaction when an independently verified customer has deliberately authorized this precise transaction and delegated the final choice to the identified, supervised display. Bind the delegation to its purpose, outputs, revisions, recipient and short lease. This trusts that terminal for the final gesture. Record the method. Disable it on untrusted devices, a general kiosk without such a session and for sensitive or continuing disclosure. Prefer a private confirmation in those cases.
- **No phone or no account proof.** Provide the same desk route. Staff can offer an attended alternative. They cannot impersonate the holder, grant a subscription or use a copied UID to see central fields.
- **Decline.** Do not require authentication to stop this interaction. Remember an authenticated refusal across channels. A refusal with only presentation evidence creates a bounded referral on this card and check. It cannot disable the whole person's account. See [scope and reset](staff-exceptions.md).

This extra work occurs at an actual new decision. Encourage review at enrollment and before arrival. No paired phone or repeated approval is needed for routine taps covered by a current, qualifying grant.

## Online, one card at a time

![Account, Cards, Sharing. The selected Launch day card is beside Requested, Active and Previous.](consent/sharing.png)

Open **Account → Cards → Launch day · 4821 → Sharing**. Resolve the selected assignment and its current generation on the server. Changing cards reloads the complete view. Never use the appearance, printed number or the last four digits as the lookup key. Unrelated organizations learn nothing about this list.

| Section | Customer action |
| --- | --- |
| Requested | Review the verified request, private values or derivations, whether values are verified, expiry, effect of declining, any storage and use of earlier versions. Decide once. |
| Active | See who can receive what, which card or membership is covered, last access, scope of history, changes, offline copies and end date. **Manage** can stop future sharing. |
| At the desk | A previously declined check has no repeat Accept control. Show the responsible desk and the customer's decision history. Display a new request only after authorized reset. |
| This card only | A manual record is labeled with source, purpose and expiry. Offer correction or removal through the issuer. Keep it out of “Active” profile permissions. |
| Previous | Expired, withdrawn, refused, superseded, used once and staff-resolved records have separate labels and dates. Never imply that a used-once receipt grants another view. |

![Private customer decision with exact outputs.](consent/review.png) ![Managing a standing photo and name permission with Stop sharing.](consent/manage.png)

A **card** grant is bound to the current registration and assignment. A **membership** grant explicitly says it covers the named membership on linked cards. Display it on every relevant card, label the broader scope and warn before changing it everywhere. A current registration list is an index into existing rights. It never grants new rights. List pending invitations without a card separately under Account. Loss, return or transfer ends the old card's capabilities. A recipient never inherits the previous owner's decisions.

**After withdrawal**, deny new reads immediately at the authority and remove the field from open online views on invalidation or lease expiry. Disclose each allowed offline copy's latest expiry and any lawful retention. An authorized user may already have seen the value. A program that needs a discontinued check uses the desk route. The private account retains withdrawal, dispute and correction tools even when a desk is closed.

## Surface and accessibility contract

Use the same content model across devices. Copy the deployed spacing, typography, dark and light tokens and control heights. Preserve adequate contrast for field names as well as actions. The proofs use flat surfaces, ordinary dividers and the existing PassBook characters. No glow or new navigation.

| Surface | Existing components used in the static proofs | Proposed addition |
| --- | --- | --- |
| Staff phone | `src/web/scan/staff-sheet/sheet-frame.tsx:SheetFrame, SheetButton`, `scan/live/customer-buddy.tsx:CustomerBuddy` | Customer-only handoff with a rotated presentation option |
| Lobby | `scan/kiosk/screens/panel-shell.tsx:PanelShell`, `kiosk-chrome.tsx:KioskBrand, KioskButton`, the `walkin-review.tsx` row pattern and `slate.tsx:SlateCard` | Dedicated disclosure step and neutral desk state |
| Operator | `scan/visual-operator.tsx:OperatorVisual` with `OperatorWorkspace`, `RecordNav`, `RecordBand`, `RecordIdentity` and `RecordActions` | Private action selection for the scoped record |
| Manager at the device | Existing `scan/visual-call-manager.tsx:CallManagerVisual` states, Lobby `HelpCard`, staff `BadgeIn`, `SheetFrame`, `SheetButton` and the same kit form controls as Operator | [Attended case resolution](on-device-manager.md) after manager verification and a fresh customer tap |
| Account | `src/web/ui/layout/app-shell.tsx:AppShell` at holder width, `Wordmark`, `PageHeader`, `Card`, `ListRow`, `KeyValue` and `Button` | Account sections and card-specific review |

The illustrations are static compositions using synthetic fixtures and proposed states. They do not imply these workflows exist in the product.

Use the [modal dialog focus pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), keyboard reachability and logical reading order. Reserve at least 56 CSS pixels for shared-screen actions. Keep the two choices in the fixed sheet footer. For large text or long translated lists use a paged review with **Next** and **Back** until the decision page. A user must be able to decline or exit at any time. Never clip mandatory terms. Make long text available to assistive technology without requiring scroll-position detection. Prefer a plain summary and a separate review for any sensitive change.

Proposed inactivity interval is 90 seconds for a value-free request. Following the [W3C timing guidance](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html), provide at least 20 seconds' warning with **More time** usable at least ten times, or transfer to an untimed private review. Extending the reading time cannot extend a presentation, authentication or grant. Wipe on device hide or lost custody. Re-check authority when the customer continues. Test [WCAG 2.2](https://www.w3.org/TR/WCAG22/) orientation, reflow, timing, pointer cancellation, target size, focus, contrast and accessible authentication on real devices.

Details of issuance, device permissions, concurrent decisions and commit checks are in the [consent protocol](consent-protocol.md).
