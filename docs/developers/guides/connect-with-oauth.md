---
id: connect-with-oauth
title: Connect with OAuth
line: Sign in to a vendor, revoke
status: ready
---
A connector that signs in with OAuth connects through the vendor's consent page. PassBook owns the flow: state, PKCE, the callback, refresh and revoke. You end with a connection that holds tokens, and you can disconnect it again.

The flow belongs to a person. A key cannot start it, because the sign-in binds to a session.

## Check the connector uses OAuth

Read the connector. `capabilities.auth` is `oauth2` for one that does.

```sh
curl "https://passbook.mobile/api/v1/connectors/$CONNECTOR_TYPE" \
  -H "Authorization: Bearer $PASSBOOK_KEY"
```

On any other connection, the start call answers `422` [VALIDATION](/developers/errors/VALIDATION). Connectors that sign in with a secret take it in `secrets` on `POST /connections`.

## Create the connection

Create it as usual, without tokens. Keep its `id`.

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
| `refused` | The person declined at the vendor. |
| `expired` | The `state` ran out. Start again. |
| `failed` | The vendor's answer was refused. Start again. |

Tokens are stored encrypted and refreshed before they expire. You never receive them.

## Disconnect

Revoking asks the vendor to cancel the grant, then deletes the stored tokens. It needs a recent sign-in too.

```sh
curl -X POST "https://passbook.mobile/api/v1/connections/$CONNECTION_ID/oauth/revoke" \
  -H "Cookie: $SESSION_COOKIE"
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

The browser returns with `oauth=connected`, and a revoke answers `{"revoked":true}`.
