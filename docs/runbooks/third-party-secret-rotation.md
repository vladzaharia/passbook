---
tags: runbook, secrets, rotation, production
confirm: true
profile: passbook-owner
---
# Third-Party Secret Rotation

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Rotates the secrets that third parties issue and that have no runbook of their own: the Turnstile secret, the Polaris ID client secret, the Cloudflare deploy token and the Play service account key. Rotate one section at a time. Each section issues the new value, sets it, checks it, then revokes the old one. Rotate at once if a value may have leaked. Other secrets: [[KEK Rotation]], [[MAC Key Rotation]], [[Breakglass Token]], [[Platform Certificate Renewal]], [[Apple Provisioner Key Rotation]], [[Polaris Binding Key Rotation]], [[Google Wallet Key Rotation]].

## Prerequisites

- `gh` is signed in with admin rights on the repo. `npx wrangler login` is done, or the profile defines `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- Profile `passbook-owner` holds the new value under the name each section gives. Put it in the profile before the `put` step; the old value stays in the vault until its revoke step is done.
- Values go through stdin or a file, never a command line.

```sh name=check-access confirm=no
gh auth status && npx wrangler whoami
```

## 1. TURNSTILE_SECRET

Issued in the Cloudflare dashboard, Turnstile, the widget whose hostnames include the `PUBLIC_BASE_URL` host: Rotate secret key. The site key (`vars.TURNSTILE_SITE_KEY`) does not change. The dashboard can keep the old secret valid for a short while; sign-in and access-request forms fail with the old one after that.

Profile name: `TURNSTILE_SECRET`.

```sh name=put-turnstile-secret confirm="Set TURNSTILE_SECRET on the production Worker?"
: "${TURNSTILE_SECRET:?add it to the profile}" && printf %s "$TURNSTILE_SECRET" | npx wrangler secret put TURNSTILE_SECRET
```

Verify: the secret is listed, and the status page row `turnstile` reads as expected after the deploy.

```sh name=verify-turnstile-secret confirm=no
npx wrangler secret list | grep -c TURNSTILE_SECRET && npm run deploy:check -- --secrets
```

Revoke the old one: in the dashboard, end the grace period of the previous secret if it was kept. Remove the old value from the vault.

## 2. OIDC_CLIENT_SECRET

Only for a registered Polaris ID client; the default public client has none. Issued in Polaris ID, Administration, OIDC Clients, the PassBook client: Generate new secret. Polaris ID shows it once.

Profile name: `OIDC_CLIENT_SECRET`.

```sh name=put-oidc-client-secret confirm="Set OIDC_CLIENT_SECRET on the production Worker?"
: "${OIDC_CLIENT_SECRET:?add it to the profile}" && printf %s "$OIDC_CLIENT_SECRET" | npx wrangler secret put OIDC_CLIENT_SECRET
```

Verify: the secret is listed, then sign in to the console with a Polaris ID account in a fresh browser session; the callback completes.

```sh name=verify-oidc-client-secret confirm=no
npx wrangler secret list | grep -c OIDC_CLIENT_SECRET
```

Revoke the old one: Polaris ID invalidates the previous secret when the new one is generated. If it offers a separate revoke, use it. Remove the old value from the vault.

## 3. CLOUDFLARE_API_TOKEN (CI deploys)

Issued in the Cloudflare dashboard (My Profile, API Tokens): create a new custom token with the scopes in [[Automatic Deploys Setup]]. Create the new token before deleting the old one so no deploy fails in between.

Profile names: `CLOUDFLARE_API_TOKEN` (new value), `CLOUDFLARE_ACCOUNT_ID`.

```sh name=check-new-token confirm=no
: "${CLOUDFLARE_API_TOKEN:?add the new token to the profile}" && npx wrangler whoami
```

```sh name=set-api-token confirm="Set CLOUDFLARE_API_TOKEN in the production environment?"
: "${CLOUDFLARE_API_TOKEN:?add it to the profile}" && printf %s "$CLOUDFLARE_API_TOKEN" | gh secret set CLOUDFLARE_API_TOKEN --env production
```

Verify: the secret's update time is now, and the next deploy run on `main` succeeds.

```sh name=verify-api-token confirm=no
gh secret list --env production && gh run list --workflow deploy.yml --limit 3
```

Revoke the old one: in the dashboard, API Tokens, delete the previous token. Remove its value from the vault and from any other profile that held it.

## 4. PLAY_SERVICE_ACCOUNT_JSON

Issued in Google Cloud, IAM, Service Accounts, the Play publishing account: Keys, Add key, JSON. Save the file outside the repo. The account's Play Console permissions do not change.

```sh name=set-params confirm=no
export PLAY_SERVICE_ACCOUNT_FILE="${PLAY_SERVICE_ACCOUNT_FILE:-}"
```

```sh name=set-service-account-secret confirm="Set the PLAY_SERVICE_ACCOUNT_JSON secret on this GitHub repo?"
: "${PLAY_SERVICE_ACCOUNT_FILE:?run set-params and set the file path}" && gh secret set PLAY_SERVICE_ACCOUNT_JSON < "$PLAY_SERVICE_ACCOUNT_FILE"
```

Verify: the secret's update time is now, and the next Android Reader release uploads to the internal track ([[Release Android Reader]]).

```sh name=verify-service-account-secret confirm=no
gh secret list | grep PLAY_SERVICE_ACCOUNT_JSON
```

Revoke the old one: in Google Cloud, Service Accounts, Keys, delete the previous key. Then delete the local file.

```sh name=delete-service-account-file confirm="Delete the local service account key file?"
: "${PLAY_SERVICE_ACCOUNT_FILE:?run set-params first}" && rm -P "$PLAY_SERVICE_ACCOUNT_FILE"
```
