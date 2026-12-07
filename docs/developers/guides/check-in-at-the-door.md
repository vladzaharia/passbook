---
id: check-in-at-the-door
title: Check in at the door
line: Scan and admit
status: ready
ops: passes.getPassesById
---
A terminal reads a pass and admits the holder. You end with a pass admitted once, a second scan answered `already_done`, and the admit undone. You need a pass: make one with [issue on purchase](/developers/guides/issue-on-purchase). Its ticket starts in 2030, which the first step shows.

## Scan the pass early

Every terminal call names its terminal in `x-passbook-device` and sends an `idempotencyKey` in the body, not in the `Idempotency-Key` header. The key must be a UUID v7: version digit 7. A v4 from `uuidgen` is refused with [422 VALIDATION](/developers/errors/VALIDATION). Make one with `uuidgen | tr A-Z a-z | sed -E 's/^(.{14})4/\17/'`.

- **Sandbox:** your key scans as the Sandbox terminal. Send `x-passbook-device: sandbox`. It needs no pairing and no `scans:write`, and it acts in Test only.
- **Your organization:** use a key with `scans:write` bound to one of its terminals. Make terminals in Scanning and send the terminal's id.

{{show door-resolve}}

`resolve` shows what a scan would do and records nothing. The answer is `kind: heads_up`, `reason: not_yet_valid`, and `at`: when the ticket opens, in 2030. A camera terminal sends the code the pass's barcode carries (`input.code`, `method: camera`); this guide sends the pass `id` with `method: manual`, which finds the same pass.

## Lift the ticket's dates

`single` admits a pass once. A pass's check-in window defaults to its ticket's start and end; `null` removes both. In your organization, set them as epoch milliseconds. Paste the pass `id` into the path.

{{run check-in-rules}}

Read them back with [the rules](console:passes.getPassesByIdCheckIn).

## Admit the pass

{{show door-check-in}}

`actionId: "auto"` applies the pass's rule. The answer is `kind: ok`. Keep its `scanId` and `undoUntil`.

## Scan it again

Send a new `idempotencyKey`. The same key replays the first answer.

{{show door-again}}

The answer is `kind: heads_up`, `reason: already_done`. Nothing was admitted.

## Undo a scan

Undo reverses an admit made by mistake, before `undoUntil` and only for scans the same key made. Paste the `scanId` from the admit answer, not from the second scan: it has nothing to undo.

{{show undo-scan}}

See the [terminal reference](/developers/reference/terminal).

## If it fails

| Code | Cause | Fix |
| --- | --- | --- |
| [422 DEVICE_REQUIRED](/developers/errors/DEVICE_REQUIRED) | No `x-passbook-device`. | Send `sandbox`, or your terminal's id. |
| [404 TERMINAL_NOT_FOUND](/developers/errors/TERMINAL_NOT_FOUND) | The header names no terminal this key may act as. | In a sandbox send `sandbox`. Elsewhere send a terminal of your organization. |
| [422 VALIDATION](/developers/errors/VALIDATION) | `idempotencyKey` is not a UUID v7. | Set the version digit to 7. |
| [404 SCAN_NOT_FOUND](/developers/errors/SCAN_NOT_FOUND) | The scan is not an admit of this key. | Undo the `scanId` of the admit. |

## Sign out

`POST /scan/sign-out` with a pass id marks the person out of every tracked place and collects a lent tag (`tag`: `returned`, or `not_returned` to report it lost). Send `read` instead of `passId` to tap the lent tag. The same `idempotencyKey` repeats the first answer. A terminal that is in no scanning session, or whose session has no zones, marks nobody out: the answer counts those places in `stillInside`.

## Show a live code

A rolling pass refuses a static code: the door answers [403 BADGE_NOT_ACCEPTED](/developers/errors/BADGE_NOT_ACCEPTED) with reason `rolling_static`. The holder shows the live code instead (LiveCode). The code is an SVG with `refreshInMs` and `validForMs`; fetch a new one after `refreshInMs`.

- **Holder, signed in:** `GET /api/v1/me/passes/{id}/code`.
- **Holder, pass link:** `GET /p/{token}/code`.

A pass or token that is not available answers [404 HOLDER_CODE_NOT_FOUND](/developers/errors/HOLDER_CODE_NOT_FOUND), the same for both cases. To start rolling on a pass, see [update a pass](/developers/guides/update-a-pass).

## Let in a held scan

A manager lets in a held or refused scan with Greenlight, by presenting a Manager badge and PIN.

1. `POST /api/v1/scan/approvals/override` with `kind: "act"` and the `request` of the scan you want to let in. The answer has a `challenge`, a `summary` and `expiresAt`. The challenge lasts 120 seconds.
2. The manager presents a Manager badge: `POST /api/v1/scan/approvals/override/{id}` with a `read`. Then send the `challenge` and the manager's `pin`. The answer has an `overrideId`.
3. Send the scan again as an action with `approval: { overrideId }`. The grant is single use and lasts 60 seconds.

Or, for a held scan you already have: `POST /api/v1/scan/overrides` with `overrideOf` (the held scan's id), an `approval` with a `pin`, and an optional `note` (`forgot_out`, `known`, `paid` or `other`). Then `POST /api/v1/scan/overrides/{scanId}/note` says why the person was let in.

| Code | Cause | Fix |
| --- | --- | --- |
| [403 APPROVAL_LEVEL](/developers/errors/APPROVAL_LEVEL) | The approver's assurance is below the action's. The answer says `required`, `have` and `stepUp`. | Raise the approver's sign-in, or use a Manager. |
| [409 APPROVAL_GRANT_INVALID](/developers/errors/APPROVAL_GRANT_INVALID) | The grant expired, was spent, or does not match the request. | Open a new override and redo the steps. |
| [429 OVERRIDE_LIMIT](/developers/errors/OVERRIDE_LIMIT) | The override limit is reached. | Check the override policy. |

## Call a manager

A scanner asks for a manager with a help request: `POST /api/v1/scan/help` with `kind: "help"` and `topic: "scanner_help"`. The label on the device is Call manager. A manager lists open requests with `GET /api/v1/scan/help`, takes one with `POST /api/v1/scan/help/{id}/claim`, and closes it with `POST /api/v1/scan/help/{id}/resolve`.

## Result

The admit answered `ok`, and the second scan answered `already_done`. After the undo the pass admits again.
