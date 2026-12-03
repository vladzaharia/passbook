---
id: connect-with-oauth
title: Connect with OAuth
line: Sign in to a vendor, revoke
status: soon
---
> Not available yet. No shipped connector signs in with OAuth. The first is Shopify.

A connector that signs in with OAuth connects through the vendor's consent page. PassBook owns the flow: state, PKCE, the callback, refresh and revoke. You end with a connection that holds tokens, and you can disconnect it again.

Only a signed-in person starts the flow. A key can disconnect.

## Check the connector uses OAuth

Read the connector. `capabilities.auth` is `oauth2` for one that does.

```sh
curl "https://passbook.mobile/api/v1/connectors/$CONNECTOR_TYPE" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

On any other connection, the start call answers `422` [VALIDATION](/developers/errors/VALIDATION). Connectors that sign in with a secret take it in `secrets` on `POST /connections`.

## Create the connection

Create it without tokens. `orgId`, `connectorType`, `name` and `config` are required. Keep its `id`.

```sh
curl -X POST "https://passbook.mobile/api/v1/connections" \
  -H "Authorization: Bearer $PASSBOOK_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"orgId\":\"$ORG_ID\",\"connectorType\":\"$CONNECTOR_TYPE\",\"name\":\"Northwind bookings\",\"config\":{},\"mode\":\"poll\"}"
```

The platform needs the vendor app's credentials as the Worker secrets `OAUTH_<TYPE>_CLIENT_ID` and `OAUTH_<TYPE>_CLIENT_SECRET`, with `<TYPE>` the connector type in upper case. The platform operator sets them, not the organization. Without them the start call fails.

## Start the sign-in

Call this from a signed-in session, such as the admin. The redirect URI is fixed by the server. The call needs a recent sign-in: an older session gets [STEP_UP_REQUIRED](/developers/errors/STEP_UP_REQUIRED). It is rate limited.

```json run=connections.postConnectionsByIdOauthStart
{}
```

The answer is `{ "url": "..." }`. Send the person there. The vendor asks for consent and returns the browser to `/hooks/oauth/{type}/callback`.

## The callback

The callback checks the session cookie and the single-use `state`, then redirects to `/admin/connections/{id}?oauth=<outcome>`:

| `oauth` | Meaning |
| --- | --- |
| `connected` | Tokens stored. The connection can sync. |
| `refused` | The vendor answered `error=access_denied`: the person declined. |
| `expired` | The `state` ran out after ten minutes, or the vendor refused the code as `invalid_grant`. Start again. |
| `failed` | Any other vendor error, or the code exchange failed. Start again. |

A callback with no session, or with a `state` that is unknown, used, or belongs to another user, session, organization or connector, answers a bare `404 NOT_FOUND` with no redirect.
Tokens are stored encrypted and refreshed before they expire. You never receive them.

## Disconnect

Revoking asks the vendor to cancel the grant, then deletes the stored tokens. A key with `connections:write` can revoke; a person needs a recent sign-in.

```sh
curl -X POST "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/oauth/revoke" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

The answer is `{"revoked":true}`.

## If it fails

| Code | Cause | Fix |
| --- | --- | --- |
| [403 FORBIDDEN](/developers/errors/FORBIDDEN) | A key started the flow. | Start it from a signed-in session. |
| [STEP_UP_REQUIRED](/developers/errors/STEP_UP_REQUIRED) | The session signed in too long ago. | Sign in again. |
| [404 CONNECTION_NOT_FOUND](/developers/errors/CONNECTION_NOT_FOUND) | Wrong connection, or a Test environment. | Use the live organization. |
| [422 VALIDATION](/developers/errors/VALIDATION) | The connector does not use OAuth. | Check `capabilities.auth`. |

## Result

The connection holds tokens you never see, refreshed before they expire. After a revoke the answer is `{"revoked":true}` and the stored tokens are gone.
