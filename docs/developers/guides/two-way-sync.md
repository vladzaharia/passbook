---
id: two-way-sync
title: Two-way sync
line: Outbound, conflicts, retries
status: soon
---
> Not available yet. No shipped connector writes upstream. The first is Stripe.

A connection can send pass changes upstream as well as read them. Turn that on, watch the outbound queue, and settle the fields both sides changed. You end with outbound on, an empty `dead` count and no open conflicts.

Stored connections have no Test environment: a Test key gets `404` [CONNECTION_NOT_FOUND](/developers/errors/CONNECTION_NOT_FOUND). Reading needs `connections:read`; changing needs `connections:write`.

## Check the connector can write

Only a connector that declares `write` and `outbound` can send changes. Read the connector's capabilities.

```sh
curl "https://passbook.mobile/api/v1/connectors/$CONNECTOR_TYPE" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

Look for `capabilities.write.objects` and `capabilities.outbound.events`. If both are empty, turning outbound on is refused with `422` [VALIDATION](/developers/errors/VALIDATION).

## Pick a direction per field

A mapping entry has a `direction`: `in` (upstream to PassBook, the default), `out` or `both`. A `both` field needs a `master`: `platform` or `external`, the side that wins when both changed it.

```json
{
  "tier": { "from": "/Plan", "direction": "both", "master": "platform" },
  "validUntil": { "from": "/Valid until" }
}
```

Send it as `mapping` when you create or update the connection. A field locked by hand on the platform side beats upstream changes too.

## Turn outbound on

`deleteOnVoid` makes a voided or removed pass delete the upstream record. Left out, it keeps its current value. `false`, the default, keeps the upstream record. Turning outbound on starts at the organization's newest event: it does not replay history.

```json run=connections.putConnectionsByIdOutbound
{
  "enabled": true,
  "deleteOnVoid": false
}
```

The answer holds `enabled`, `deleteOnVoid`, and the backlog: `pending` and `dead`. `GET /connections/{id}/outbound` reads it again.

## Watch and retry operations

Each upstream write is an operation. Filter by `status`: `pending`, `done` or `dead`.

```sh
curl "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/ops?status=dead" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

A dead operation ran out of retries. `lastErrorCode` says why. Fix the cause, then put it back in the queue.

```sh
curl -X POST "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/ops/$OP_ID/retry" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

A retry of a finished operation is `409` [CONNECTION_OP_DONE](/developers/errors/CONNECTION_OP_DONE). To hear about a dead operation as it happens, subscribe to `connection.op_failed` ([React to events](/developers/guides/react-to-events)).

## Settle conflicts

A conflict is a field both sides changed. `winner` is the side the rule kept: `rule` is `master` for a `both` field, `lock` for a field locked on the platform side.

```sh
curl "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/conflicts?status=open" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

Each item shows `platformValue` and `externalValue`. Keep one side. `platform` keeps the platform value for that field and this pass, and locks the field; `external` lifts any lock so the next sync applies the upstream value.

```json run=connections.postConnectionsByIdConflictsByCidResolve
{ "keep": "platform" }
```

The answer is the conflict with `state: "resolved"` and `kept`. Resolving again with the same side returns it unchanged; the other side is `409` [CONNECTION_CONFLICT_RESOLVED](/developers/errors/CONNECTION_CONFLICT_RESOLVED).

## Held voids

A sync that would void many passes stops and waits. `POST /connections/{id}/void-hold` takes `{"action":"discard"}` to clear the hold. `confirm` lets the voids through and needs a signed-in person with a recent sign-in (else [STEP_UP_REQUIRED](/developers/errors/STEP_UP_REQUIRED)): a key gets `403` [FORBIDDEN](/developers/errors/FORBIDDEN).

## If it fails

| Code | Cause | Fix |
| --- | --- | --- |
| [422 VALIDATION](/developers/errors/VALIDATION) | The connector sends nothing upstream, or deletes no upstream record. | Check its capabilities. |
| [404 CONNECTION_CONFLICT_NOT_FOUND](/developers/errors/CONNECTION_CONFLICT_NOT_FOUND) | The `cid` is not on this connection. | List the conflicts and use an `id` from the page. |
| [404 CONNECTION_NOT_FOUND](/developers/errors/CONNECTION_NOT_FOUND) | Wrong connection, or a Test key. | Use a live key. |

## Result

Outbound is on, the `dead` count is empty and no conflict is open.
