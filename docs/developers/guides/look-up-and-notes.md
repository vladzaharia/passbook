---
id: look-up-and-notes
title: Look up and notes
line: Read a person, leave a note
status: ready
ops: passes.getPassesById
---
Look up reads who a code or tag is for, without checking anyone in. Notes are short lines staff leave on a person's pass. You end with a look up, a check-in made from it, a note added and read back, and the look-ups listed. You need a pass: make one with [issue on purchase](/developers/guides/issue-on-purchase). In the product the feature is "Look up"; the API calls it `identify`.

## Look up a pass

`POST /scan/identify` takes the same body as `resolve` (a terminal id in `x-passbook-device`, a UUID v7 `idempotencyKey`, `input`, `clientTs`) plus `via`: `scan` for a code read, `lookup` for a name search pick, `help` for a help request's record.

{{show look-up}}

Look up writes no scan. It never admits, never counts toward the door, and a webhook does not fire. The answer has `outcome`: `identified`, `not_found` or `refused` with a `reason`. A `record` comes only with `identified`: `holder`, up to 6 `passes` (a tag linked to a person lists each), `recent` scans (up to 5) and, for some roles, `notes`. Each pass has `inNow` (a plain fact, not a warning) and `actions`: `check_in` with `allowed`.

What the record shows depends on the staff role:

| Role | Shows |
| --- | --- |
| Door | Holder, passes, recent scans. No notes. |
| Desk | The same, plus the 5 newest notes and the total. |
| Manager | As Desk. A Console session and a manager act as Manager. |

A till or API terminal key (`scans:write`, bound to a terminal) may look up and gets the Door projection, if the terminal's `identify` setting is not `off`. A rolling code is checked read-only: a stale one answers `code_expired` (a known handle) or `not_found`; a static code on a rolling pass answers `refused`, `rolling_static` with no record. Search by name or ask for the live code.

## Who may look up

A device may only if its settings allow it (`identify`: `off`, `allowed` or `default`), or the signed-in staff member has the capability, or is a manager. The answer to anyone else is [403 IDENTIFY_NOT_ALLOWED](/developers/errors/IDENTIFY_NOT_ALLOWED). Kiosks, customer screens and monitors are refused with [403 IDENTIFY_DEVICE](/developers/errors/IDENTIFY_DEVICE). Reusing an `idempotencyKey` for another code answers [409 IDENTIFY_KEY_REUSED](/developers/errors/IDENTIFY_KEY_REUSED). Misses count with `resolve`'s, so look up is not a way to probe codes.

## Check in from a look up

`actions` offers `check_in`. Send it as an ordinary act with `origin.identifyId` set to the look up's `id`.

{{show look-up-check-in}}

- `input` must be `{ passId, method: "manual" }`, the identified pass. A code or tag input is refused.
- Send it within 120 seconds, from the same terminal. Each look up admits once.
- A bound origin skips the lookup pick rule, because a person already chose this pass.
- Actions that set a value refuse an identify origin.
- A stale, foreign, used or mismatched id answers [409 IDENTIFY_ORIGIN](/developers/errors/IDENTIFY_ORIGIN).
- A look up that read a rolling code raises the code's mark when the check-in lands, so one live code admits once.
- Offline, the device queues the check-in with its code. On replay the server reads the code again; a look up id is not needed. A queued rolling read that no longer verifies is recorded as `refused`, `rolling_failed`.

## Add a note

A note is one line, 1 to 280 characters, on a person's pass. A pass keeps 100; a device may add 10 per pass per day. Notes follow the holder: when the pass is transferred, its notes are deleted.

An organization key reads with `scans:read` and adds with `scans:write`. A key bound to terminals is refused with [403 NOTE_ROLE](/developers/errors/NOTE_ROLE): use an organization key. `idempotencyKey` makes a retry one note. The author reads `API key`. A sandbox key has no `scans:write`: the add is refused with `MISSING_SCOPE`.

{{show note-add}}

{{show note-list}}

Newest first. Edit and delete (`PATCH`, `DELETE` on `/scan/passes/{passId}/notes/{noteId}`) are for scanner devices and Console managers: the author, or a manager. The body never reaches the audit log, only its length. Notes age with the scans retention window.

Scanner devices use `GET|POST /scan/passes/{passId}/notes`. Desk and above read and add. Kiosks and the like get [403 NOTE_DEVICE](/developers/errors/NOTE_DEVICE).

## Send notes queued offline

A device that looked someone up offline knows only the code. `POST /scan/notes/sync` takes up to 50 `items`, oldest first. Each has `body`, `idempotencyKey`, `clientTs` and a `target`: `{ passId }`, or `{ code, method }`, which the server resolves as the door would.

The call answers 200 with one result per item, in order. `NOTE_TARGET` and `NOTE_HOLDER_CHANGED` are item results, not HTTP errors:

| `status` | Meaning | Do |
| --- | --- | --- |
| `saved` | Saved, or already saved under that key. Carries the note. | Drop it from the queue. |
| `dropped` | Refused for good. `code`: `NOTE_TARGET` (no pass, or a static code on a rolling pass), `NOTE_HOLDER_CHANGED` (the pass changed holder after `clientTs`, so the note never lands on the next holder), `PASS_NOT_FOUND`, `NOTE_CAP`, `NOTE_DEVICE_CAP`. | Drop it and tell the user. |
| `limited` | Rate limit hit before this item was decided. | Resend only these items after `retryAfterMs`. |

## Notes on a help request

A help request carries its own notes, apart from the person's. The requesting device sends `note` with the raise, or `POST /scan/help/{id}/notes` (`body`, `idempotencyKey`) while the request is open or claimed. A request keeps 10. They end with the request and never appear on a person's record. Responders read them in the request's detail.

## List look ups

`GET /scans` returns scans by default. `kind=identify` returns look ups, `kind=all` both, told apart by `kind`. `GET /scans/identifies/{id}` reads one.

{{run look-up-feed}}

A key with `scans:read` gets ids only: `passId`, `templateId`, `scannerId`, `usedScanId`, `outcome`, `reason`, `via`. Pass titles, staff and template names are for Console sessions. An existing client that does not send `kind` sees no new rows.

## If it fails

| Code | Cause | Fix |
| --- | --- | --- |
| [403 IDENTIFY_NOT_ALLOWED](/developers/errors/IDENTIFY_NOT_ALLOWED) | Neither the device nor the staff member may look up. | Allow it in the device settings or on the staff member. |
| [403 IDENTIFY_DEVICE](/developers/errors/IDENTIFY_DEVICE) | A kiosk, customer screen or monitor. | Use a scanner or Operator device. |
| [409 IDENTIFY_ORIGIN](/developers/errors/IDENTIFY_ORIGIN) | The origin is older than 120 s, used, foreign or for another pass. | Look up again, then check in. |
| [403 NOTE_ROLE](/developers/errors/NOTE_ROLE) | A terminal key, or a role below Desk, wrote or read notes. | Use an organization key, or a Desk device. |

## Result

The look up answered `identified` and wrote no scan. The check-in made from it admitted once. The note reads back with `by: API key`, and the feed lists the look up.
