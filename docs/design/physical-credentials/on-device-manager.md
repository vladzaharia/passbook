# A manager at the scanner or kiosk

A customer can stay where they are. **Call manager** on the staff scanner or **Get help** in Lobby brings someone to them. Once the manager arrives, they authenticate at that device and the customer presents the card again. The manager has the same three [staff choices](staff-exceptions.md) as Operator. The call is optional when a manager is already there.

## Call and arrival

![The handheld Call manager control on a staff scanner.](consent/call.png) ![The existing waiting state.](consent/waiting.png) ![The existing claimed state.](consent/claimed.png)

Use the existing control, status pill, name for the requester where already permitted, collapse, cancel and queue. No second dispatch system. Continue ordinary scanning while a call is folded. The customer may leave, so a claim never opens the last record or resumes someone else's visit.

![Lobby after a manager has agreed to come to this kiosk.](consent/khelp.png)

Keep **Please see the desk** on a prior decline. Retain **Get help** and **Done**. Acknowledging receipt of a message earns “Help requested”. Only show that someone is coming after an eligible responder commits to attend. No staff name, customer name or reason in Lobby. If no manager answers, the customer can still use the desk.

## At the device

![Manager badge prompt on the scanner.](consent/mbadge.png) ![Staff PIN on the original scanner.](consent/mpin.png) ![Staff are prompted to read the customer’s card, with no previous details.](consent/mpresent.png) ![The three choices appear after the customer presents the card again.](consent/mchoice.png)

1. **Take back the screen.** On a handheld, return it to staff and restore the staff orientation. In Lobby, use the existing two-second staff hotspot on the Help or desk result. Stop guest capture, clear the public display, advance the interaction epoch, discard the prior pending action and suppress the mirror. Do not pass guest state to the staff UI.
2. **Authenticate locally.** Use the current badge reader and PIN controls. Require a named, current Manager with the relevant site and action permissions. The staff badge must never enter the customer scan loop. Do not fall back to a shared approval PIN, a claimed call or the original Door operator's authority.
3. **Re-present the customer's card.** Take exactly one customer input with staff capture closed. Re-evaluate its current assignment, required check, eligibility and presenter evidence. A different card, handoff or visit cannot inherit the previous referral. A Basic UID alone cannot bind the person. Keep the staff form blank and the reason private.
4. **Resolve one check.** Show only permitted actions. Apply the same rules, proof, fields, reason, expiry, audit and revocation as Operator. If other people can see the display or the form needs sensitive evidence, move to a private desk. A kiosk with no safe way to read this card cannot recover an assignment from its label.
5. **Hand back.** Clear the staff draft, close the privilege and restore the original named operator or empty Lobby session. For reset, offer the ordinary customer choice only after leaving the staff sheet. A still-present customer can continue by presenting the same card. Perform a fresh ordinary admission check before entry.

![Lobby staff sheet after authentication and re-presentation.](consent/kchoice.png)

![Staff type only the locally supplied fields.](consent/madd.png) ![Staff confirm one fresh request.](consent/mreset.png) ![Staff confirm the scope of the exception.](consent/mskip.png)

| Decision | Result at this device | On another card |
| --- | --- | --- |
| Add to this card only | Ask for the minimum permitted information. Store it against the active assignment, organization and enrollment. The physical tag stays unchanged. | No local information, no new permission |
| Reset consent check | Give the customer one chance to reconsider. Staff never see the customer's private preview. A timeout leaves the refusal in force. | No reset |
| Skip for this person | Show the affected enrollment and end. Record the limited waiver. Return to normal checks. | Same waiver only for that beneficiary, enrollment and check |

## Three independent decisions

```mermaid
sequenceDiagram
  participant S as Original device
  participant H as Scan help
  participant M as Manager
  participant P as Profile service
  participant W as Admission writer
  S->>H: Get help (opaque referral, no profile facts)
  H-->>M: Manager needed at West entrance
  M->>H: Claim on a different staff device
  H-->>S: Claimed
  M->>S: Attend, open staff, present badge and PIN
  S->>P: Fresh customer tap and site-bound manager proof
  P-->>S: Permitted choices and current case revision
  S->>P: Commit one choice
  P-->>S: Receipt and next step
  S->>S: End manager authority, clear private state
  opt Reset requested
    S->>P: Customer decision with required proof
  end
  S->>W: Present again and recheck entry
  W-->>S: Ordinary result
```

**Dispatch, staff decision and admission commit separately.** A manager with no second device can simply walk over, authenticate and help. No claim from the calling scanner. A canceled or expired call cannot authorize or erase a staff action. A completed action may close the linked call by a guarded service transition. Never approve a different pending override.

## Existing paths and required changes

All paths below start in `src/`. The current source has call controls, staff sessions and admission approvals. **Profile cases and restricted local manager grants are proposed.** The delivery gaps below matter even though the screens already exist.

| Today | Integration |
| --- | --- |
| `web/scan/scan-loop.tsx` mounts `help/call-manager-host.tsx:CallManagerHost`. `help/use-call-manager.ts:callManagerAvailable` checks active, online, paired staff and help settings. `ui/call-manager.tsx:CallManager` guards the first second against another tap. | Let the same control attach the current opaque referral while back in staff mode. Keep the existing non-profile flow intact. |
| `web/scan/operator/workspace/{workspace,status-bar}.tsx` and `operator/call-manager/{call-manager.tsx,use-call-manager.ts}` use the Operator control. `help/call-manager.ts:createCallManager` raises `{kind:'help',topic:'scanner_help',idempotencyKey}`. | Preserve one live call per device, retry with the same key, closing a popover, and explicit cancellation. Do not attach a private case to an unrelated existing request. Finish or cancel that request first. |
| `web/scan/kiosk/{reduce-flow,reduce}.ts`, `screens/{slate,help-card,kiosk-stage}.tsx`. `SlateCard` can offer help and `HelpCard` shows a public result. | Use `panels.help`, no `onAsk` or `lastRefusal`. Use `kiosk_help`. Today opening Help can reset via `toHome`. Add a referral-to-Help transition that discards guest data but carries only the dispatch lease into the help controller for its first exchange. Real Home, Done or a new visit invalidates it. Keep the hotspot active even when the customer is waiting. Do not manufacture a refused admission ID. |
| `worker/modules/kiosk/help-view.ts:onTheWayOf` indicates availability including a configured webhook. `reduce-flow.ts:onHelpView` can latch that indication. | Add a confirmed attendance state based on a live, eligible claim and explicitly clear it on release or expiry. Availability, opening hours or webhook delivery alone give no arrival commitment. |
| `worker/modules/scan/routes-help.ts:registerScanHelpRoutes` registers `POST /api/v1/scan/help` and the existing read, claim, release, resolve, cancel and note operations. `help-raise.ts:raiseHelp` calls `help-raise-facts.ts:deriveHelpFacts`. Ordinary help normally requires Desk. | Extend `shared/contracts/scan-help.ts:ScanHelpRaiseSchema` and `scan-kiosk-api.ts:KioskHelpRaiseSchema` for a versioned optional one-use locator. Derive `needs:'manager'` from the live referral inside the service. Reject arbitrary caller-supplied escalation. Bind to org, mode, scanner, site, session and interaction. Keep the public topic, no pass or action payload. |
| `scan/help-claim.ts:assertNotSelf` excludes both the requesting device and employee. `help-come.ts:comeHere` is for approvals. `help-resolve.ts:resolveHelp` can handle generic help at Desk rank. | Retain the self-claim exclusion. Require a Manager on claim **and** handled resolution of this variant, including direct calls without a claim. Require relevant live permissions. Treat claiming this call as a promise to attend. No approval or remote resolution of personal data through help. |
| `scan/help-raise-errors.ts:ringHelp`, `push.ts:pushHelp`, `help-expire.ts:sweepHelp` and existing help history. `web/scan/help/use-requester.ts` is requester-only. `help/request-card.tsx:RequestCard` has a visual fixture in `visual-override.tsx`. | Keep hub delivery, optional push, pull on reconnect and existing expiry. Wire a live responder in the eligible staff workspace using an attendance-only variant of the existing request card with location, Claim, Release and Handled. Replace the approval-specific accessible names. Never invoke `comeHere`, approve, deny or redeem. Filter delivery and repeat authorization on the server. Test a real two-device claim. A rendered fixture proves layout only. |

### Staff takeover and cleanup

- **Handheld.** Model the transaction on `web/scan/result/use-badge-override.ts:useBadgeOverride` and `worker/modules/scan/{override-start,override-grant,act-override-spend}.ts`. The original employee remains signed in. Keep a separate, transient manager actor. `shared/contracts/scan-badges.ts:OverrideStartSchema` currently covers act and undo. Never use an act override, `approval.ts:verifyApproval`, `staff-step-up.ts:stepUp` for another employee or `override-close-help.ts:closeHelpOnDevice` with a fabricated action hash.
- **Lobby.** `kiosk/screens/kiosk-stage.tsx:StaffHotspot` and `web/scan/staff-sheet/idle.ts` provide the hold and sheet timeout. `kiosk/reduce-flow.ts:reduceInput` resets via `reduce.ts:toHome` before opening staff. Keep that wipe including cancellation of outstanding help and late guest results. The underlying staff case survives independently. Enter through `kiosk/reduce-badge.ts:onStaffRead`, `effects.ts` and `worker/modules/scan/{routes-staff-session,routes-staff-badge}.ts`. Use `POST /scan/staff/badge` and `/scan/staff/badge/pin` under `/api/v1` where supported. Keep `worker/modules/kiosk/staff-session-view.ts:kioskStaffSession` minimal. A medium-assurance badge can sign in without a PIN under `scan/staff-badge-sign-in.ts:signInWithBadgeRead` and `scan/badge-level.ts:pinNeeded`. When a fresh personal PIN is absent, require a purpose-bound PIN challenge at `/start` and validate at `/confirm`. Do not add a kiosk step-up route. A PIN-only login cannot identify an arbitrary named manager by supplying an ID and cannot satisfy this grant.
- **Limit authority.** `scan/staff-session.ts:signInStaff` and `staff-binding.ts:boundStaff` still govern staff lifetime. Respect the kiosk sheet's 20 s inactivity close and 60 s session idle, five-minute absolute maximum. Require a fresh badge and PIN if the binding cannot meet the assurance level. Separate the new decision from `kiosk/approve.ts:issueApproval` and `scan/kiosk-approval-actor.ts:oneActApprover`. Use `DELETE /scan/staff` on return from Lobby staff. Never use `/scan/kiosk/staff/exit`, which unpairs the device.
- **Private entry.** The ordinary Lobby UI cannot assume a raw UID, authenticated native reader or external reader. Qualify the staff input path separately. Today `web/scan/kiosk/reduce-flow.ts:reduceInput` delegates staff reads to `reduce-badge.ts:onStaffRead`. Introduce a distinct, armed `await_customer` state before that branch. After manager confirmation send exactly one customer read to `/open`. Do not dispatch it as a badge, `kioskScan`, lookup, act or approval. Return to a locked staff state on error. Require a protected, managed device with a suitable reader and private display. Block screen mirroring, screenshots where supported, passive previews, logs and drafts. Lock before background, timeout, card switch, pause, role change or sign-out. Never promise a browser can stop a camera pointed at the screen.

## Proposed transaction contract

Register `routes-profile-manager.ts` alongside `routes-profile-desk.ts`. In both cases call the same `people/desk.ts` with the effective actor. Unless marked DELETE, routes use POST under `/api/v1/scan/profile-manager` for handheld and `/api/v1/scan/kiosk/staff/profile-manager` for Lobby. Allowlist the latter exactly in `KIOSK_ALLOWED_ENDPOINTS` and enforce `scan/guard-kiosk.ts:kioskGate`, named staff binding, device token, origin and applicable CSRF checks, including on resume. Block actions when paused. New schemas live in `shared/contracts/scan-profile-manager.ts`. No generic access to Operator or Person.

| Suffix | Input and authority | Response |
| --- | --- | --- |
| `/start` | On handheld, requesting staff and presented manager badge. On Lobby, fresh staff badge binding and its PIN state. One purpose only. | Challenge ID and next required proof. No profile or account hints. |
| `/confirm` | Proof from the existing badge verification service and personal PIN, with its anti-hammering and assurance checks. On Lobby validate the just-completed PIN binding without asking twice. | Session-bound reference only. Maximum 120 s to complete challenge. |
| `/open` | Authenticated manager and fresh customer evidence. Recompute case and verify it matches the active referral if the call is still attached. | Case ID, revision, opaque single-use `presentationId`, local display alias, public terms, allowed choices and expiry. No central values or past visitor list. |
| `/resolve` | [DeskCommit](consent-protocol.md) plus manager grant ID. Require `profile.card_write`, `profile.reset` or `profile.skip` for the chosen action. | Receipt and neutral next step. One decision per grant within 60 s of opening or the shorter binding window. |
| `/receipt` | After loss, fresh local proof of the original manager, same device and site, still authorized, original operation ID. No expired grant or form body required. | Receipt status only, never fields, authority or another write. Unavailable or unrelated results receive the same neutral response. |
| `DELETE /grants/{id}` | Same device and still-bound staff, revoke only. Idempotent. No case payload. | Empty success. Never opens or renews a case. |

Clear the display and drafts immediately, independently of networking. Request deletion of the manager grant **before** Lobby's `DELETE /scan/staff`, then leave the guest device empty. For device pause, allow the grant DELETE with `paused: 'answer'` and a current binding as required by `guard-kiosk.ts:STAFF_ROUTE`. A parent scanning-session pause or closure blocks POST under `scan/guard-session-admits.ts:assertSessionAdmits`. No exception for a new decision or receipt query. Revoke on pause or binding loss and enforce expiry even if the terminal never returns. Resolve a lost decision after normal authenticated service resumes.

Keep `scan_help_requests` and its checked topics (`migrations/0298_scan_help.sql`). Follow the existing webhook feed, interaction tombstones, help levels and notes in `0350_help_webhook_feed.sql`, `0536_kiosk_session_tombstone.sql`, `0545_scan_help_levels.sql` and `0563_scan_help_notes.sql`. Proposed private `profile_help_links` uniquely associates a help ID with an expiring locator hash, case revision and requesting interaction. Current `help-raise.ts` can return `helpByKey` on requester and key alone, and `repo-help.ts:insertHelp` inserts one request. Add a checked batch to validate and consume the locator, insert the request and private link, pin the original operation digest and enqueue notice before dispatch. On retry return the original call for an exact match only. Reject key collisions with unrelated calls. Disable freeform notes both on raise and on `/notes`. Never include case IDs, data, check type, purpose or refusal in pushes, help DTOs, notes, analytics or event feeds.

Proposed `profile_manager_grants` stores opaque token hashes, phase, actor, requester, device, staff binding, org, mode, site, session, policy and authority epochs, expiry and consumption. At open, bind exactly one case, revision, assignment, presentation and set of permitted actions. At commit bind the chosen action digest. Use the desk writer's checked batch for grant spend, decision and receipt. Unique device, grant and idempotency key for receipt lookup. Replaying a lost response returns the same receipt after authorization. A different command cannot reuse it. Revoke all outstanding grants on staff or binding change.

## Failure tests

- Manager arrives before claim, after cancellation or while another customer is scanning. End that visit safely first. Re-present the correct card. Never restore a draft or disclose another person's details.
- Desk employee claims a manager-only request, requester attempts self-claim, role drops mid-form, wrong PIN, revoked badge or stale session. Reject each attempt server-side with no grant. A manager already present may authenticate directly without claiming the call.
- Change policy, withdraw or transfer the pass between open and save. A concurrent desk decision wins at most once. On failure destroy the draft and refresh. Lose a successful response and recover its receipt without writing twice.
- Disconnect before a call, during a wipe or after reset. Do not promise attendance, cache sensitive fields or defer consent mutations. The staff alternative requires live authority. Preserve self-service operations that need no check.
- Inspect kiosk home, handoff, mirror, operator feed, webhook, push, analytics, crash reports, back navigation and delayed callbacks after every transition. None may reveal the refusal, form, PIN, case or customer. Verify the original staff session survives handheld use and the kiosk is still paired.
