---
id: links-and-external-ids
title: Links and external IDs
line: Tie a pass to upstream objects
status: ready
---
A pass keeps its own upstream record as its primary link. Add secondary links for the other upstream objects it belongs to, such as a booking and its invoice. You end with a pass linked to `booking_8841`, found again by that id.

Links belong to stored connections. A Test key gets `404` [CONNECTION_NOT_FOUND](/developers/errors/CONNECTION_NOT_FOUND). A key needs `connections:write` to add or remove a link and `connections:read` to list them.

## Link a pass

`localId` is the pass. `objectType` is your name for the upstream object: letters, digits, dots, dashes and underscores. `record` is reserved for the pass's own binding. Use `$CONNECTION_ID` for your connection and `$PASS_ID` for a Live pass of the same organization.

```json run=connections.postConnectionsByIdLinks
{
  "objectType": "booking",
  "externalId": "booking_8841",
  "localId": "0193a1b2-7c00-7000-8000-0059709b2a3c"
}
```

The answer is `201` with the link: `role` is `secondary` and `state` is `active`. Keep its `id`.

```sh
curl -X POST "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/links" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"objectType\":\"booking\",\"externalId\":\"booking_8841\",\"localId\":\"$PASS_ID\"}"
```

## Find a pass by upstream id

List one connection's links, or search every connection of an organization with `GET /links`. Filters: `objectType`, `externalId`, `state` (`active` or `tombstoned`) and `role` (`primary` or `secondary`). Without `connectionId`, a key searches its own organization.

```sh
curl "https://passbook.mobile/api/v1/links?objectType=booking&externalId=booking_8841" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

The answer is a page: `items` and `nextCursor`. Send `nextCursor` as `cursor` for the next page. `localId` is the pass.

To search one connection, use `GET /connections/{id}/links` with the same filters.

## Remove a link

```sh
curl -X DELETE "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/links/$LINK_ID" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

The answer is `{"ok":true}`. The pass and the upstream object stay. A `primary` link is refused: unbind the pass from its connection instead.

## If it fails

| Code | Cause | Fix |
| --- | --- | --- |
| [404 CONNECTION_NOT_FOUND](/developers/errors/CONNECTION_NOT_FOUND) | The connection is not in your organization, or the key is a Test key. | Use a live key and a connection `id` from `GET /connections`. |
| [409 LINK_EXISTS](/developers/errors/LINK_EXISTS) | The upstream object or the pass is already linked with this object type. | Remove the old link first. |
| [409 LINK_PRIMARY](/developers/errors/LINK_PRIMARY) | The link is the pass's own binding. | Unbind the pass from the connection. |
| [404 LINK_NOT_FOUND](/developers/errors/LINK_NOT_FOUND) | The `linkId` is not on this connection. | List the links and use an `id` from the page. |
| [422 VALIDATION](/developers/errors/VALIDATION) | `objectType` is `record`, has a bad character, or the pass is not in this organization. | Fix the field named in `fields`. |

## Result

`GET /links?externalId=booking_8841` returns one `secondary` link whose `localId` is the pass.
