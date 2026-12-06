---
id: update-a-pass
title: Update a pass
line: Change fields, notify
status: ready
ops: passes.getPassesById
---
Change a field on a pass you made, handle a stale version, and void the pass if the order is cancelled. You need a pass: make one with [issue on purchase](/developers/guides/issue-on-purchase) and set `PASS_ID` to its `id`.

## Read the version

Every change names the `version` you last read. Set `VERSION` to the `version` in the answer.

{{run read-pass}}

## Change a field

`PATCH` takes the fields to change under `input`. Send `If-Match` with the `VERSION` you read: if the pass changed since, the call is refused instead of overwriting it. `notify: true` asks for a push to phones that have the pass.

{{run update-field}}

The answer is the pass with `version` one higher. The `ETag` header carries the same number: use it as the next `VERSION`.

## Guard against a stale write

An `If-Match` that is not the pass's current version is `412` [VERSION_CONFLICT](/developers/errors/VERSION_CONFLICT). This request sends version 0, which no pass has ever had.

{{show stale-write}}

Handle it by reading the pass again, applying your change to what you read, and sending the new `version`. Without `If-Match`, the last write wins.

## Read what changed

{{run pass-activity}}

The activity list is newest first. `pass.updated` carries the new `version`. With `notify`, a `push.queued` entry follows: a sandbox queues the push and never sends it. The pass detail lists every version.

## Start LiveCode

A pass whose template declares `scan.rolling` can show LiveCode: a scan code that changes on its own. Starting it needs the `passes:write` scope and the `passes.rolling` feature (Season Pass and up). The call is `POST /api/v1/passes/{id}/rolling`; it republishes the pass, so Wallet fetches the first LiveCode.

```bash
curl -X POST "https://passbook.mobile/api/v1/passes/$PASS_ID/rolling" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

A pass that already rolls is left as it is. Refusals:

| Status | Code | Cause |
| --- | --- | --- |
| `403` | [FEATURE_NOT_INCLUDED](/developers/errors/FEATURE_NOT_INCLUDED) | The plan lacks `passes.rolling` |
| `400` | [ROLLING_NOT_CONFIGURED](/developers/errors/ROLLING_NOT_CONFIGURED) | The template has no `scan.rolling` |
| `409` | [PASS_NOT_ACTIVE](/developers/errors/PASS_NOT_ACTIVE) | The pass is voided or removed |

The holder sees the code change on its own, every `scan.rolling.interval` seconds. A screenshot stops scanning when the code moves on, so a copied code is no use at the door.

## Void a pass

A voided pass shows as void and scans are refused. The record and its link stay.

{{run void-pass}}

Undo it:

{{run unvoid-pass}}

To end a pass for good, see [pass lifecycle](/developers/guides/pass-lifecycle).

## Result

Read the pass: `subtitle` says Ada Lovelace and `version` is one higher than before. The activity list holds the `pass.updated` entry. Nothing was pushed to a phone; the pass detail and the activity list are the proof.
