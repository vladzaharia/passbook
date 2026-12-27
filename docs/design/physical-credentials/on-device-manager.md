# A manager at the scanner or kiosk

A customer can stay where they are. **Call manager** on the staff scanner or **Get help** in Lobby brings someone to them. Once the manager arrives, they authenticate at that device and the customer presents the card again. The manager has the same three [staff choices](staff-exceptions.md) as Operator. The call is optional when a manager is already there.

The illustrated case uses a physical card. For a digital-only pass, prompt **Present customer’s pass** and take fresh, approved presentation evidence. Offer reset or skip when authorized. A private desk can handle [attended recovery](staff-exceptions.md). Manual card-only storage always requires that card.

## Call and arrival

![The handheld Call manager control on a staff scanner.](consent/call.png) ![The existing waiting state.](consent/waiting.png) ![The existing claimed state.](consent/claimed.png)

Use the existing control, status pill, name for the requester where already permitted, collapse, cancel and queue. No second dispatch system. Continue ordinary scanning while a call is folded. The customer may leave, so a claim never opens the last record or resumes someone else's visit.

![Lobby after a manager has agreed to come to this kiosk.](consent/khelp.png)

Keep **Please see the desk** on a prior decline. Retain **Get help** and **Done**. Acknowledging receipt of a message earns “Help requested”. Only show that someone is coming after an eligible responder commits to attend. No staff name, customer name or reason in Lobby. If no manager answers, the customer can still use the desk.

## At the device

![Manager badge prompt on the scanner.](consent/mbadge.png) ![Staff PIN on the original scanner.](consent/mpin.png) ![Staff are prompted to read the customer’s card, with no previous details.](consent/mpresent.png) ![The three choices appear after the customer presents the card again.](consent/mchoice.png)

1. **Take back the screen.** On a handheld, return it to staff and restore the staff orientation. In Lobby, use the existing two-second staff hotspot on the Help or desk result. Stop guest capture, clear the public display, advance the interaction epoch, discard the prior pending action and suppress the mirror. Do not pass guest state to the staff UI.
2. **Authenticate locally.** On the staff scanner choose **Use badge** for **Approve one pass review?** In Lobby, use the staff sheet’s BadgeIn keypad. Require a named, current Manager with the relevant site and action permissions. The staff badge must never enter the customer scan loop. Do not fall back to a shared approval PIN, a claimed call or the original Door operator's authority.
3. **Re-present the customer's card.** Take exactly one customer input with staff capture closed. Re-evaluate the issued pass, beneficiary, current assignment, required check, eligibility and presenter evidence. For a staff hold, the read must match the current case. For an authorized desk or Lobby session, derive the live case from this read. A new card or visit cannot inherit a previous referral. A Basic UID alone cannot bind the person. Keep the staff form blank and the reason private.
4. **Resolve one check.** Show only permitted actions. Apply the same rules, proof, fields, reason, expiry, audit and revocation as Operator. If other people can see the display or the form needs sensitive evidence, move to a private desk. A kiosk with no safe way to read this card cannot recover an assignment from its label.
5. **Hand back.** Clear the staff draft, close the privilege and restore the original named operator or empty Lobby session. For reset, offer the ordinary customer choice only after leaving the staff sheet. A still-present customer can continue by presenting the same card. Perform a fresh ordinary admission check before entry.

### Approval layout

![Handheld badge and PIN trays with the proposed flat Lobby keypad.](consent/approvals.png)

**Use one keypad treatment.** Keep the familiar three columns, the empty cell before zero, the existing Backspace glyph and a separate full-width Cancel. A manager should be able to correct a digit without changing grip. The sixth digit submits. Do not add a second confirmation key. The badge and PIN authorize one review. The decision itself has its own confirmation.

| Existing component under `src/web/scan/` | Proposed dimensions and states |
| --- | --- |
| `result/override-trays.tsx:OverrideListenTray, OverridePinTray` and `boot/badge-parts.tsx:ChallengeBar` | Leave 16 CSS px between the timer and the title, 14 on displays at most 640 px tall. Use the tray’s 16 px side insets. Keep the title left-aligned, clear of the timer and above the device or badge row. |
| `ui/tray.tsx:Tray`, `ui/tray.css`, `result/{override,approval-tray}.css` | Let the tray fit its content within the visible viewport and safe areas. Use 16 px before Cancel, 12 on short phones. Retain a 56 px Cancel control. Keep the action reachable above an inset or keyboard. At large text sizes let the body scroll. |
| `ui/keypad.tsx:Keypad` on both devices | Use the handheld’s flat `--sd-fill-gray`, `--sd-strong` numerals, 16 px corners and 8 px gaps. Reduce gaps to 6 on a short phone. Handset keys are 48–60 px high. Backspace has the same fill. Retain focus, disabled, pressed and reduced-motion states. |
| `staff-sheet/{badge-in.tsx,staff-sheet.css}` and `kiosk/screens/kiosk-controls.css` | Today's Lobby sheet adds a raised background, key shadows and a contrasting delete key. In this proposal remove those layers for the numeric PIN pad only. Retain Lobby's adaptive touch sizes, 420 px maximum width, title, Back and outline Cancel. Leave the guest keyboard unchanged. |

![The revised Lobby staff PIN step after a manager badge.](consent/kpin.png)

**Retry in place.** Keep `PinDots`, the private draft and the existing live error text. On the handheld a short retry message occupies the prompt line. In Lobby keep the reserved note row. The keys and Cancel must stay put. Erase the old digits. Announce the failure once. A terminal refusal, time limit or lost session closes the challenge or disables entry under the original rules.

![Wrong PIN on the scanner.](consent/mwrong.png)

![Wrong PIN on the kiosk.](consent/kwrong.png)

### Private choices

![Lobby staff sheet after authentication and re-presentation.](consent/kchoice.png)

![Staff type only the locally supplied fields.](consent/madd.png) ![Staff confirm one fresh request.](consent/mreset.png) ![Staff confirm the scope of the exception.](consent/mskip.png)

| Decision | Result at this device | On another card |
| --- | --- | --- |
| Add to this card only | Ask for the minimum permitted information. Store it against the selected pass, its beneficiary, the active assignment and organization. The physical tag stays unchanged. | No local information, no new permission |
| Reset consent check | Give the customer one chance to reconsider. Staff never see the customer's private preview. A timeout leaves the refusal in force. | No reset |
| Skip for this person | Show the affected pass and end. Record the limited waiver. Return to normal checks. | Same waiver only for that beneficiary, pass and check |

## Three independent decisions

```mermaid
sequenceDiagram
  participant H as Scan help
  participant S as Original device
  participant B as Badge approval
  participant P as Profile service
  participant W as Admission writer
  opt Manager needed
    S->>H: Request help at West entrance
    H-->>S: Manager claims the call
  end
  alt Staff scanner
    S->>B: Verify manager badge and PIN
    B-->>S: One profile override ID
  else Lobby
    S->>B: End visit and sign in with badge and PIN
    B-->>S: Fresh manager session
  end
  S->>P: Customer presents the card again
  P-->>S: Permitted choices for this case
  S->>P: Confirm one staff decision
  P-->>S: Receipt and next step
  S->>S: Close staff review and wipe
  opt Reset requested
    S->>P: Customer choice and proof
  end
  S->>W: Present again and recheck entry
  W-->>S: Ordinary result
```

**Dispatch, staff decision and admission commit separately.** A manager with no second device can simply walk over, authenticate and help. No claim from the calling scanner. A canceled or expired call cannot authorize or erase a staff action. A completed action may close the linked call by a guarded service transition. Never approve a different pending override.

## Existing paths and required changes

All paths below start in `src/`. The current source has call controls, staff sessions and admission approvals. **Extend the existing override and BadgeIn systems for a profile case.** The delivery gaps below matter even though the screens already exist.

| Today | Integration |
| --- | --- |
| `web/scan/scan-loop.tsx` mounts `help/call-manager-host.tsx:CallManagerHost`. `help/use-call-manager.ts:callManagerAvailable` checks active, online, paired staff and help settings. `ui/call-manager.tsx:CallManager` guards the first second against another tap. | Let the same control attach the current opaque referral while back in staff mode. Keep the existing non-profile flow intact. |
| `web/scan/operator/workspace/{workspace,status-bar}.tsx` and `operator/call-manager/{call-manager.tsx,use-call-manager.ts}` use the Operator control. `help/call-manager.ts:createCallManager` raises `{kind:'help',topic:'scanner_help',idempotencyKey}`. | Preserve one live call per device, retry with the same key, closing a popover, and explicit cancellation. Do not attach a private case to an unrelated existing request. Finish or cancel that request first. |
| `web/scan/kiosk/{reduce-flow,reduce}.ts`, `screens/{slate,help-card,kiosk-stage}.tsx`. `SlateCard` can offer help and `HelpCard` shows a public result. | Use `panels.help`, no `onAsk` or `lastRefusal`. Use `kiosk_help`. Today opening Help can reset via `toHome`. Add a referral-to-Help transition that discards guest data but carries only the dispatch lease into the help controller for its first exchange. Real Home, Done or a new visit invalidates it. Keep the hotspot active even when the customer is waiting. Do not manufacture a refused admission ID. |
| `worker/modules/kiosk/help-view.ts:onTheWayOf` indicates availability including a configured webhook. `reduce-flow.ts:onHelpView` can latch that indication. | Add a confirmed attendance state based on a live, eligible claim and explicitly clear it on release or expiry. Availability, opening hours or webhook delivery alone give no arrival commitment. |
| `worker/modules/scan/routes-help.ts:registerScanHelpRoutes` registers `POST /api/v1/scan/help` and the existing read, claim, release, resolve, cancel and note operations. `help-raise.ts:raiseHelp` calls `help-raise-facts.ts:deriveHelpFacts`. Ordinary help normally requires Desk. | Extend `shared/contracts/scan-help.ts:ScanHelpRaiseSchema` and `scan-kiosk-api.ts:KioskHelpRaiseSchema` for a versioned optional one-use locator. Derive `needs:'manager'` from the live referral inside the service. Reject arbitrary caller-supplied escalation. Bind to org, mode, scanner, site, session and interaction. Keep the public topic, no pass or action payload. |
| `scan/help-claim.ts:assertNotSelf` excludes both the requesting device and employee. `help-come.ts:comeHere` is for approvals. `help-resolve.ts:resolveHelp` can handle generic help at Desk rank. | Retain the self-claim exclusion. Require a Manager on claim **and** handled resolution of this variant, including direct calls without a claim. Require relevant live permissions. Treat claiming this call as a promise to attend. No approval or remote resolution of personal data through help. |
| `scan/help-raise-errors.ts:ringHelp`, `push.ts:pushHelp`, `help-expire.ts:sweepHelp` and existing help history. `web/scan/help/use-requester.ts` is requester-only. `help/request-card.tsx:RequestCard` has a visual fixture in `visual-override.tsx`. | Keep hub delivery, optional push, pull on reconnect and existing expiry. Wire a live responder in the eligible staff workspace using an attendance-only variant of the existing request card with location, Claim, Release and Handled. Replace the approval-specific accessible names. Never invoke `comeHere`, approve, deny or redeem. Filter delivery and repeat authorization on the server. Test a real two-device claim. A rendered fixture proves layout only. |

## Reuse the approval system

**Existing code at `aa55d57f0d`.** A badge on somebody else’s scanner uses an override. A badge at a kiosk starts a staff session. An already authorized operator acts as themselves. The proposal adds a purpose to the first path and a stricter PIN option to the second. Both use the [same desk service](consent-protocol.md). There is no additional manager sign-in, approval queue, PIN store or grant table.

| Who is holding the device | Existing path | Change for a profile case |
| --- | --- | --- |
| A manager helping a signed-in employee | `web/scan/ui/approval-dock.tsx:ApprovalDock` → `result/use-hold-badge.ts:useHoldBadge` → `result/use-badge-override.ts:useBadgeOverride` → `input/badge-flow.ts:openBadgeFlow`. `result/override-trays.tsx:OverrideListenTray, OverridePinTray` render the challenge. | Add a typed profile hold beside `needs_approval`. Keep **Use badge**, **Call manager** and **Done**. Never construct a pass verdict to activate the dock. Bind the flow to the staff interaction. Only offer factors that meet the policy. |
| A manager at an Operator station | `operator/record/{record,pin-dialog,pin-keypad}.tsx` and `result/approval-sheet.tsx` already select the touch or keyboard workflow. | Mount the same badge override in the record. Keep the existing dialog and input-mode selection. The ordinary Manager PIN or manager-code submission is for its own actions. Use the private badge PIN draft for this challenge. |
| Named staff with the requisite authority | Current staff binding, `boot/use-badge-step-up.ts` and `worker/modules/scan/staff-step-up.ts:stepUp` for the same person. | Open the desk case directly at an eligible staff station. Require fresh proof where needed. Never self-approve a second-person override or replace the requesting employee with another employee’s step-up. |
| A manager in Lobby | `web/scan/kiosk/screens/{staff-hotspot,staff-panel}.tsx` → `staff-sheet/badge-in.tsx:BadgeIn` → `kiosk/reduce-badge.ts:onStaffRead` and `effects.ts` → `kiosk/api.ts`. | Keep the hotspot and staff session. For this staff action route the badge through `BadgeIn` with `allowStaffPin={false}`. Require the manager’s personal PIN challenge. Preserve `ApprovePanel` for its existing single admission. A profile referral is never an overridable admission refusal. |

### Staff scanner and Operator

Paths here are relative to `src/`. Reuse `web/scan/api/scan-api-badge.ts:badgeCalls` and `worker/modules/scan/routes-override.ts:registerScanOverrideRoutes`. Keep the current scanner authentication, CSRF, `passes:operate` guard and no-store responses. The service must also require a current named staff requester on a paired staff device, an enabled badge policy and the specific assistance capability. Exclude kiosk, terminal, API key and unsigned use.

1. **Start on a held case.** Extend `shared/contracts/scan-badges.ts:OverrideStartSchema` with a strict `profile` variant. For a current referral use its staff-only review attempt. If the original visit ended, first let the customer present their card to obtain a fresh attempt, or present the eligible digital pass. Help ID, QR display text, last pass, typed card number and the spent dispatch locator are insufficient.
2. **Derive the scope.** In `scan/override-start.ts:startOverride` handle the variant explicitly before the act/undo split. Load the active case, its revision, issued pass, beneficiary generation, channel and presentation restriction from the server. Check device, site, org, mode, session, requester, authority epochs, policy version, check and purpose. Freeze them and the policy’s permitted action set in the request and binding hashes. Extend `summaryHashOf` and `bindingHashOf` without changing the serialized act or undo input. Use the existing summary with `action: "one pass review"`, the device label and null holder, amount, max and reason. No decision or private value in approval history.
3. **Verify the manager.** Keep `scan/override-grant.ts:confirmOverride`, `confirmRead`, `confirmPin`, `resolveBadgeRead`, badge commit checks, `override-pin.ts:verifyOverridePin`, factor floors and hourly budgets. Require a distinct active Manager and a personal PIN even when the badge alone would satisfy a routine approval. Refuse missing PIN enrollment or a disallowed factor. Reuse `BADGE_PIN_REQUIRED` and the same challenge. Do not substitute a shared approval code.
4. **Stop before redeeming.** Today `useBadgeOverride` submits an act immediately on receiving a grant, with an else branch for undo. Split both it and the server dispatch exhaustively by kind. A profile grant arms one fresh customer presentation. It cannot call `act`, `undo`, `help/auto-redeem.ts` or an admit endpoint. Show the existing approval receipt as approval to review one case. The final staff decision needs its own desk receipt.
5. **Resolve.** Check the fresh presentation against the frozen pass, beneficiary, channel, applicable assignment and binding generation, and permitted set. Open once and bind the approved review to that presentation. The manager chooses and confirms one precise operation. Verify its additional permission and consume the override in the same D1 batch as the decision, as specified below. If the card differs, discard the attempt. A valid profile approval cannot move to another visit.

Proposed first request to the existing `POST /api/v1/scan/approvals/override`, with synthetic IDs.

```json
{
  "kind": "profile",
  "request": {
    "attemptId": "019d6567-2020-7123-8000-000000000075",
    "idempotencyKey": "019d6567-2020-7123-8000-000000000076"
  }
}
```

Return the current `OverrideChallengeSchema`. Post the existing `{read}` and then `{challenge,pin}` to `/api/v1/scan/approvals/override/{id}`. An approved response has `{overrideId,expiresAt}`. Keep the handheld confirmation generic (“Manager verified”). The requesting employee stays signed in. Lobby can use its own signed-in staff name from `KioskStaffSessionSchema`. Keep the `BADGE_LIMITS` upper bounds of 120 seconds to present the badge, 60 seconds for the PIN and 60 seconds **from grant** for the intervention. An earlier parent deadline wins. Opening, retries and keyboard activity never renew authority. Require a new review on expiry.

### Lobby

- On entry use `kiosk/reduce.ts:toHome` to advance the guest epoch, cancel the outstanding public interaction and clear the guest display. Finish any pending public help interaction as usual. A restricted server-side case survives. Keep the staff menu, the 20-second sheet inactivity close, 60-second staff idle limit and five-minute absolute maximum. Use the shorter attendance window for a profile decision.
- Reuse `POST /api/v1/scan/staff/badge` and `/staff/badge/pin` under the same scan prefix. Add a tightening-only `requirePersonalPin: true` option to `shared/contracts/scan-badge-step-up.ts:BadgeSignInSchema`. Pass it through `scan/routes-staff-badge.ts`, which currently forwards only the read. In `scan/staff-badge-sign-in.ts:signInWithBadgeRead` use the existing `issueBadgeChallenge` for `sign_in` even if ordinary sign-in would be PIN-free. Require an enrolled personal PIN and retain the kiosk floor, attempt counters, replay checks and badge fences. Use `staff-badge-pin-sign-in.ts:signInWithBadgePin` to bind once. Keep `kiosk/staff-session-view.ts:kioskStaffSession` minimal.
- Verify the server’s binding on every open and write independently of that client option. Require `staffVia='badge'`, `staffPinKind='personal'`, a current Manager, fresh `staffSince`, `staff-binding.ts:boundStaff`, `badgeBindingChecks`, device and binding epochs, site and specific permission. Allow one review within 60 seconds of this sign-in. Never request the PIN twice. Never admit a PIN-only or badge-only session. Keep staff step-up and the visitor’s override endpoints outside the kiosk allowlist.
- While a staff pad is open `reduce-flow.ts:reduceInput` normally sends reads to `onStaffRead`. Add a single armed customer state before that branch. Give the customer read only to the desk open operation. Today `screens/use-kiosk-input.ts:codeOf` drops bare UIDs and `effects.ts` sends code and method. Qualify a typed reader path before relying on physical tag evidence. No read from a label, last refusal or old guest state.
- `kiosk/approve.ts:issueApproval` and `scan/kiosk-approval-grant.ts` require a recent overridable refusal. Keep `kiosk_admit`, `oneActApprover` and `/kiosk/approve` isolated. The profile outcome can never be **Admit anyway**. On return use `DELETE /api/v1/scan/staff`. The existing kiosk staff exit unpairs a device and is inappropriate here.

## Proposed desk operations

Use `scan/routes-profile-desk.ts` → `people/desk.ts` for every surface. Staff devices share `/api/v1/scan/profile-desk` with Operator. Register only the matching staff operations at `/api/v1/scan/kiosk/staff/profile-desk` in `KIOSK_ALLOWED_ENDPOINTS`. Apply `guard-kiosk.ts:kioskGate`, current staff and device credentials, origin and CSRF. Retain `guard.ts` → `guard-session-admits.ts:assertDeviceAdmits` for device type and its internal `assertSessionAdmits` call for session restrictions. Keep the public guest paths separate.

| POST suffix | Checks and outcome |
| --- | --- |
| `/open` | Fresh customer evidence and one of direct staff, visiting manager’s `approval: {overrideId}` or a fresh kiosk staff binding. Derive authority from the route and server actor. Reserve one `presentationId` against the exact case, revision, authorized presentation and approval or binding. Return allowed actions, label, expiry and public terms. No central fields. An exact retry returns the same pending reference. |
| `/resolve` | [DeskCommit](consent-protocol.md) from that same interaction. Lock the actor and authority through `presentationId`. Enforce `profile.card_write`, `profile.reset` or `profile.skip`, the approved set, command digest and expiry. Return one receipt and neutral next step. |
| `/receipt` | Recover status for the original operation after fresh authentication of the same still-permitted manager on the same device and site. No expired grant, PIN replay, form, private fields or new decision. For an assisting manager use a strict receipt-only variant of the existing profile override bound to that operation. It can only read status and cannot open a case. Missing and unrelated look identical. |
| `/cancel` | End the matching unconsumed attempt and presentation on dismissal. Revoke locally even if disconnected. Idempotent, no renewed authority, no data. On pause reject staff writes, clear all local input immediately and let invalidated server state expire if cancellation cannot be delivered. |

For a receipt-only override use `request: {receiptFor, idempotencyKey}` instead of `attemptId`. Never accept both. Bind the hash to the operation, scope and status-only purpose. Reuse the badge and PIN challenge and spend only for the original manager. Return the same neutral challenge before checking ownership to avoid an operation lookup oracle. Keep recovery separate from the review permission and the existing **Not me** mechanism. Send the resulting override ID explicitly with the [status request](consent-protocol.md). Never infer it from the most recent grant.

### Persistence and cancellation

Keep `scan_help_requests` and its checked topics (`migrations/0298_scan_help.sql`). Follow the existing webhook feed, interaction tombstones, help levels and notes in `0350_help_webhook_feed.sql`, `0536_kiosk_session_tombstone.sql`, `0545_scan_help_levels.sql` and `0563_scan_help_notes.sql`. Proposed private `profile_help_links` uniquely associates a help ID with an expiring locator hash, case revision and requesting interaction. Current `help-raise.ts` can return `helpByKey` on requester and key alone, and `repo-help.ts:insertHelp` inserts one request. Add a checked batch to validate and consume the locator, insert the request and private link, pin the original operation digest and enqueue notice before dispatch. On retry return the original call for an exact match only. Reject key collisions with unrelated calls. Disable freeform notes both on raise and on `/notes`. Never include case IDs, data, check type, purpose or refusal in pushes, help DTOs, notes, analytics or event feeds.

Use `scan_overrides` for a visiting manager. Its `kind` constraint in `migrations/0479_scan_overrides.sql` admits only `act` and `undo` today. A future table rebuild must add `profile`, preserve the immutability triggers, indexes, `0539` hourly index, `0543` summary, subsequent constraints and receipt links. Widen `repo-override.ts` and the relevant contract and audit inventories together. Keep `scan_badge_challenges` (`0449`, `0472`) for kiosk sign-in. Reuse the existing approval receipt and disown path with generic, server-derived copy. No details about the customer in mail or staff history.

Scope the new purpose with the proposed `profile_review_attempts` and `profile_presentations`. A unique approval reference or fresh kiosk binding generation can open at most one staff presentation. Reserve the actual kiosk binding generation at open. A late or repeated status request cannot use that generation for a second case. Reserve a new attempt only on an exact, current staff hold. In `repo-override-grant.ts:overrideCheck` and `spendOverride` require an explicit kind on **every** arm. For a review also recheck personal PIN, badge, pass generations, actor, policy, requester, assignment, session and opening conditions. Include the checked override spend or kiosk attempt consumption, exactly one `profile_desk_events` row, scoped effect and receipt under the same write grant. Leave `used_scan_id` null for profile use. Uniquely link its actual desk event to the approval. Receipt-only consumption links to the existing operation, without another event or mutation.

On cancel, administrative pause, badge revocation, role change, new customer, timeout or hidden page, invalidate the attempt and fail closed. An unused override with no live matching attempt has no effect. Do not shorten the audit history. Clear drafts, close readers, suppress mirroring and restore the original staff binding or empty kiosk. A local device cannot guarantee another camera is absent. Use the desk when privacy is inadequate.

## Failure tests

- Manager arrives before claim, after cancellation or while another customer is scanning. End that visit safely first. Re-present the correct card. Never restore a draft or disclose another person's details.
- Desk employee claims a manager-only request, requester attempts self-claim, role drops mid-form, wrong PIN, revoked badge or stale session. Reject each attempt server-side with no grant. A manager already present may authenticate directly without claiming the call.
- Change policy, withdraw or transfer the pass between open and save. A concurrent desk decision wins at most once. On failure destroy the draft and refresh. Lose a successful response and recover its receipt without writing twice.
- Disconnect before a call, during a wipe or after reset. Do not promise attendance, cache sensitive fields or defer consent mutations. The staff alternative requires live authority. Preserve self-service operations that need no check.
- Inspect kiosk home, handoff, mirror, operator feed, webhook, push, analytics, crash reports, back navigation and delayed callbacks after every transition. None may reveal the refusal, form, PIN, case or customer. Verify the original staff session survives handheld use and the kiosk is still paired.
