# Customer consent on a scanner, kiosk and the web

**Proposed experience.** A customer can decide what to share at enrollment, at a staffed scanner, in Lobby or in their account. The same request has the same fields, recipient and effect in every place. An eligible tap with existing permission gets the ordinary verdict. A previous refusal of a required check goes straight to **Please see the desk**. Authorized staff can use the three [desk choices](staff-exceptions.md) at the counter or [call a manager to the same device](on-device-manager.md).

## Timing and choice

An issuer sets [Required or Optional and when to ask](pass-sharing.md) for each purpose. Start the screen with the pass and issuer. Use a separate labeled section and **Decline** and **Accept** pair for each request. The customer can leave the optional section untouched. Focus stays on the decision just made. Changing one row must never cause the next button to move under the same finger.

Before a shared scanner commits an action, ask only the required question for that action. If an optional first-scan offer is eligible, put it in the private account after success. Never prolong a public interaction to collect email or interrupt a subsequent visitor. For this example, declining eligibility and declining a receipt have different consequences.

## The question

Arc Fitness needs a full name, age bracket and city for a local day pass. The reader resolves the eligible day pass. Its approved policy selects the outputs. The customer chooses whether to supply them. Staff cannot add more fields at the counter.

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
2. Cover the whole workspace. Stop camera analysis, tag reading, delivery of scanner keystrokes, staff shortcuts, remote actions and any visible name, balance, recent scans, notifications or photo. Clear the previous customer's presentation. Show the verified request. An operator ID, previous scan receipt and membership number never appear on this surface.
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

## Optional service after a successful scan

![The customer opens an optional receipt on the staff handset.](consent/optional-scanner.png) ![The same optional choice in the Lobby panel.](consent/optional-kiosk.png)

Ordinary gates finish immediately. In an attended session the customer can deliberately open **Visit receipt** on the same device after admission. The choice is available only in the current, authenticated interaction and where a quick exit is possible. Omit it on express lanes, unresolved groups, offline readers, unknown sessions and after an equivalent refusal. Never display an email, even masked, in this request. Do not infer permission from a previous eligibility check.

- In Lobby, put the action alongside **Done** on `kiosk/screens/kiosk-greeting-card.tsx:ResultCard` without extending its existing hold. Keep Done primary in reading order. On a staffed handheld, open the customer panel from the successful result on request. Honor the same [input ownership and return rules](on-device-manager.md).
- When selected, route through `kiosk/reduce-flow.ts:reduceInput` and `screens/guest-panel.tsx:GuestPanel` or the handheld equivalent. Acquire the input claim. Bind the screen to that visit and customer proof. Use the same independent confirmation requirements as for other shared decisions. A public tap alone cannot authorize sending mail.
- Decline, Back, idle expiry, loss of session and an unverified choice never send mail or change entry. Only a verified Decline suppresses the request across channels. Close the optional interaction and erase the visit. No staff case or return to the old admission attempt. If the private account already answered, show no further question.

## Existing customer inputs

Use the current guest panel on both shared surfaces. The handheld presents it in the scanner shell. Lobby presents it within its existing journey. The customer chooses **Accept** or **Decline**. No typing is necessary to share an existing field. **Back** exits without either decision. Where a purpose needs a separate signed waiver, keep the existing waiver step and its own result.

![Existing Lobby guest details and on-screen keyboard, illustrated separately from the day pass permission.](consent/guest-input.png)

*Reference view of the current walk-in form. A day pass permission never adds the walk-in name and email requirements.*

| Task | Reuse in `src/web/scan/` | Proposed boundary |
| --- | --- | --- |
| Show a request | `kiosk/screens/guest-panel.tsx:GuestPanel, panelOpen`, `panel-shell.tsx:PanelShell` over `staff-sheet/sheet-frame.tsx:SheetFrame` and `kiosk-chrome.tsx:KioskButton` | Add one typed review state to `kiosk/types.ts`, the reducer, panel switch and `panelOpen`. Mount the same body and footer on handheld. Bind `focusKey` to the step and request revision. Use the existing Back action, scrollable body, fixed footer and safe areas. |
| Review before choosing | `kiosk/screens/{walkin-review,walkin-agreement}.tsx:WalkinReview, WalkinCheck, WalkinAgreement` | Use review rows and the existing explicit interaction pattern. Show the recipient and outputs only. Keep typed names, guardian signatures, terms acceptance, opt-in and disclosure separate. A previous walk-in cannot answer a sharing request. |
| Enter permitted details | `kiosk/screens/{walkin-panel,walkin-details}.tsx:WalkinPanel, WalkinDetails`, `input/wedge-field.tsx:ScanTextField`, kit `FormField` and `Select` | Keep walk-in entry intact. Staff who choose **Add to this card only** use the same controls for an initially blank, purpose-specific set supplied directly by the customer. Use a choice for an age bracket. Never ask for birth date to fill it. No automatic pass personalization, Person update or hidden prefill. |
| Enter characters on touch | `kiosk/screens/keys-portal.tsx:KeysPortal, showField` and `kiosk-keyboard.tsx:KioskKeyboard, applyKey` | Use the existing input layout for that field, restore focus after changes, apply the field-specific length cap, keep the active field in view. Next moves focus. It cannot approve. Support accessible text input and composition where the on-screen layout lacks required characters. |
| Protect inputs | `kiosk/screens/panel-shell.tsx:PRIVATE_INPUT` and `input/wedge-field.tsx:useWedgeField` | Apply the existing private attributes, controlled value and `onValueRestore`. Disable autofill, correction, spelling, draft retention and mirroring. Keep PIN handling separate. Clear field values and pending callbacks on dismissal. |

`shared/contracts/scan-kiosk-bodies.ts:KioskWalkInSchema` and `shared/contracts/scan-agreements.ts:AgreementAcceptanceInputSchema` continue to govern their own submissions. Reuse rendering and validation conventions from `src/web/admin/passes/schema-form/` for an allowlisted [field catalog](profile-catalog.md). The organization cannot introduce arbitrary profile paths. Send the exact choice via [SharedDecision](consent-protocol.md) or direct staff entry via `DeskCommit`. Keep `web/portal/approvals-card.tsx:ApprovalsSection` for staff approval receipts and disputes. The signed-in customer uses My passes → Day pass → Sharing.

### Who receives the next input

| Screen | Permitted input | Excluded |
| --- | --- | --- |
| Customer question | Intentional activation of the two choices, Back or an accessible extension | Card, camera, reader keystrokes, staff shortcuts, default Enter and the pointer that opened the sheet |
| Manager badge prompt | One read owned by the existing badge flow | Admission, guest and customer presentation handlers |
| Personal PIN | Existing private PIN pad and explicitly supported accessible input | Camera, scanner data, guest keyboard and raw hardware bursts |
| Present customer’s card | One fresh qualifying presentation for this case | Manager badge, old reads, unrelated card, admission and next visitor |
| Details or confirmation | Focused form controls and an explicit staff decision | Ambient scans, swipe, Enter from a reader and automatic submission |

**Handheld and Operator.** `input/claim.ts:createInputClaims` accepts only `badge` today. Add a typed customer presentation consumer to that same exclusive switch. Keep `badgeReadOf` for staff. Use `input/normalize.ts:normalizeRead` and the applicable customer evidence contract for the customer. Release on result, cancellation, staff change or unmount. A new acquisition currently ends the `BADGE_QUIET_MS` window of 1,500 ms. Preserve the outgoing badge exclusion across the handoff, require removal or a deliberate re-arm where removal is unobservable, and independently reject the manager’s own credential as customer evidence. A rolling tag message can change on each read. A timer or a byte comparison cannot prove which card is present.

**Lobby.** `kiosk/screens/kiosk-stage.tsx` gates `useKioskInput` with `readable || badgeReadable`. Keep both false during the question, PIN and form. Only the dedicated re-presentation step can route a read to the desk. `use-kiosk-input.ts:codeOf` currently accepts a code or an NDEF value and discards a bare UID. Require the [qualified reader path](reader-architecture.md) for any stronger evidence. Use the desk when this kiosk cannot provide it.

**Keyboard readers.** `paired.tsx` supplies `WedgeFieldsContext` from `platform/runtime.ts`. Lobby creates another `WedgeFields` in `use-kiosk-input.ts` and stops listening when inactive. Give its fields and source the same registration lifetime. Keep one discard-only mode in `input/wedge-source.ts:createWedgeSource` while normal scan delivery is paused. Restore the controlled value on a recognized burst, drop the suffix and suppress the read, scan event, human fallback and shortcut. Do not persist, validate remotely or submit a pending character sequence. `data-secret-input` bypasses that detector, so isolate the PIN pad at the device/input layer. If a keyboard reader and human input cannot be separated reliably, disable the reader for that interaction or move to a private accessible device. Never classify a person or grant authority by typing speed.

**Secret input.** Use `result/use-pin-draft.ts:usePinDraft`, `PinDots` and `ui/keypad.tsx:Keypad`. Take the PIN once, clear on failure, idle, hide or unmount and keep it out of public drafts, event payloads and receipts. Existing approval controls may allow another scan during PIN entry. Suppress it for this purpose. Releasing an input owner advances the interaction epoch. Drop late callbacks from every prior owner before reopening ordinary scanning.

## Who may decide

The shared device can collect the customer's choice. A reader cannot prove control of the account by reporting a button press. A genuine TrueTag can also be carried by another person.

- **Private session.** A signed-in customer can authorize the exact request directly. For a new request at a counter, a short-lived QR or link opens that request after sign-in. The customer's device shows the verified venue, key terms and matching context. Confirm on that device, then return only the permitted next step to the shared surface. Never ask the holder to type their PassBook password or a staff PIN on the scanner.
- **Already verified customer session.** The two buttons can finish an eligible low-risk, one-time interaction when an independently verified customer has deliberately authorized this precise transaction and delegated the final choice to the identified, supervised display. Bind the delegation to its purpose, outputs, revisions, recipient and short lease. This trusts that terminal for the final gesture. Record the method. Disable it on untrusted devices, a general kiosk without such a session and for sensitive or continuing disclosure. Prefer a private confirmation in those cases.
- **No phone or no account proof.** For required checks offer the same desk route. Close optional interactions without referral. Staff can offer an attended alternative for eligibility. They cannot impersonate the holder, grant a subscription or use a copied UID to see central fields.
- **Decline.** Do not require authentication to stop this interaction. Remember an authenticated refusal across channels. With presentation evidence alone, close an optional offer without recording a global refusal. Only a required check creates a bounded referral for this presentation. It cannot disable the whole person's account. See [scope and reset](staff-exceptions.md).

This extra work occurs at an actual new decision. Encourage review at enrollment and before arrival. No paired phone or repeated approval is needed for routine taps covered by a current, qualifying grant.

## Online, start with the pass

**My passes → Day pass → Sharing** is the place to review, accept, decline or withdraw. The [issued pass](pass-sharing.md) identifies the entitlement. A customer without a physical card can use the same page. **Account → Sharing** lists eligible requests once per pass, even when several cards present it. Use a short, customer-visible pass reference or a seat to distinguish two otherwise identical tickets.

**Account → Cards** filters that view. Select Launch day 4821 to see the day pass request, active gym and library permissions, and a previous weekend badge. Opening a row brings the holder to that pass's review. A past receipt opens read-only history. Keep the selected card visible where the terms limit a decision to it.

![Account, Cards, Sharing. The selected Launch day card is beside Requested, Active and Previous.](consent/sharing.png)

The star identifies the display preference. The check mark identifies the selected filter. A change of filter clears the old rows and re-resolves the assignment, beneficiary and current pass relationships on the server. Never use the appearance, printed number or the last four digits as the lookup key. Unrelated organizations learn nothing about this list.

| Section | Customer action |
| --- | --- |
| Requested | Review the verified request, private values or derivations, whether values are verified, expiry, effect of declining, any storage and use of earlier versions. Decide once. |
| Active | See who can receive what, which issued pass and presentations are covered, last access, scope of history, changes, offline copies and end date. **Manage** can stop future sharing. |
| Optional | A declined or ignored extra is absent from the next scan. The customer can deliberately open a new private request if the purpose still applies. No desk referral. |
| At the desk | A previously declined required check has no repeat Accept control. Show the responsible desk and the customer's decision history. Display a new request only after authorized reset. |
| This card only | A manual record is labeled with source, purpose and expiry. Offer correction or removal through the issuer. Keep it out of “Active” profile permissions. |
| Previous | Expired, withdrawn, refused, superseded, used once and staff-resolved records have separate labels and dates. Never imply that a used-once receipt grants another view. |

![Private customer decision with exact outputs, self-reported status and a deadline.](consent/review.png) ![Managing a standing photo and name permission with Stop sharing.](consent/manage.png)

In this example, the age band is calculated from a self-reported birth date. The request expires at 10:33 am Pacific time. A local day pass can run until 10 pm. The short permission for a single display cannot become a day-long permission.

**The scope is visible.** The gym membership allows front desk staff to see a full name, an updated portrait and up to two authorized prior portraits on cards 4821 and 6672. Stopping it affects both cards. Warn the customer before confirming. It has no effect on Arc’s day pass or a different gym membership. Card 1038 cannot inherit either permission by becoming primary.

![Launch day 4821 after staff save card-only answers.](consent/saved.png) ![Buddy 6672 still routes the same day pass to the desk. The gym permission appears on both cards.](consent/alternate.png)

*After an authenticated refusal, staff record independent answers on 4821. The same pass on 6672 still needs desk assistance. Card 6672 has no library pass.*

**After withdrawal**, deny new reads immediately at the authority and remove the field from open online views on invalidation or lease expiry. Disclose each allowed offline copy's latest expiry and any lawful retention. An authorized user may already have seen the value. A program that needs a discontinued check uses the desk route. The private account retains withdrawal, dispute and correction tools even when a desk is closed.

## Surface and accessibility contract

Use the same content model across devices. Copy the deployed spacing, typography, dark and light tokens and control heights. Preserve adequate contrast for field names as well as actions. The proofs use flat surfaces, ordinary dividers and the existing PassBook characters. No glow or new navigation.

| Surface | Existing components used in the static proofs | Proposed addition |
| --- | --- | --- |
| Staff phone | `scan/kiosk/screens/panel-shell.tsx:PanelShell`, `KioskButton`, `scan/live/customer-buddy.tsx:CustomerBuddy` | Customer-only handoff with a rotated presentation option |
| Lobby | `scan/kiosk/screens/panel-shell.tsx:PanelShell`, `kiosk-chrome.tsx:KioskBrand, KioskButton`, the `walkin-review.tsx` row pattern and `slate.tsx:SlateCard` | Dedicated disclosure step and neutral desk state |
| Operator | `scan/visual-operator.tsx:OperatorVisual` with `OperatorWorkspace`, `RecordNav`, `RecordBand`, `RecordIdentity` and `RecordActions` | Private action selection for the scoped record |
| Manager at the device | `scan/visual-call-manager.tsx:CallManagerVisual`, `OverrideTrays`, Lobby `HelpCard` and `StaffPanel` with `BadgeIn`, `SheetFrame`, `SheetButton` and `ScanTextField` | [Attended case resolution](on-device-manager.md) after manager verification and a fresh customer tap |
| Account | `src/web/ui/layout/app-shell.tsx:AppShell` at holder width, `Wordmark`, `PageHeader`, `Card`, `ListRow`, `KeyValue` and `Button` | A merged list of pass requests, primary card preference and card filter |
| My passes | `src/web/portal/{pass-detail-page,holder-pass-view}.tsx:Detail, HolderPassView`, `PassCardStage` with `templates/starter-day-pass/pass.json`, its artwork and the issuer mark from `templates/starter-access-card/thumbnail@3x.png` | Private request and linked-card rows in the existing details area. No alteration of the public pass or its barcode. |

The illustrations use the existing React controls and local styles with synthetic fixtures. In Account, give the `ListRow` leading slot room for landscape artwork. Use 108 × 68 CSS pixels for the primary card and 60 × 38 for others, reducing to 76 × 48 and 52 × 33 in narrow panels. Keep the label, suffix and count beside the image. Allow the `StatusPill` to wrap. In pass details all rows are compact. Follow the primary marker in `src/web/ui/email-list.tsx` and use a named `IconButton` for each action. They are static compositions of current controls and proposed states. They do not imply these workflows exist in the product.

Use the [modal dialog focus pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), keyboard reachability and logical reading order. Reserve at least 56 CSS pixels for shared-screen actions. Keep the two choices in the fixed sheet footer. For large text or long translated lists use a paged review with **Next** and **Back** until the decision page. A user must be able to decline or exit at any time. Never clip mandatory terms. Make long text available to assistive technology without requiring scroll-position detection. Prefer a plain summary and a separate review for any sensitive change.

Proposed inactivity interval is 90 seconds for a value-free request. Following the [W3C timing guidance](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html), provide at least 20 seconds' warning with **More time** usable at least ten times, or transfer to an untimed private review. Extending the reading time cannot extend a presentation, authentication or grant. Wipe on device hide or lost custody. Re-check authority when the customer continues. Test [WCAG 2.2](https://www.w3.org/TR/WCAG22/) orientation, reflow, timing, pointer cancellation, target size, focus, contrast and accessible authentication on real devices.

Details of issuance, device permissions, concurrent decisions and commit checks are in the [consent protocol](consent-protocol.md).
