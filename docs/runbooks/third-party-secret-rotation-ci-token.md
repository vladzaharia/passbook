---
tags: runbook, secrets, rotation, ci, production
confirm: true
profile: passbook-ci-token
---
# Third-Party Secret Rotation CI Token

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Rotates `CLOUDFLARE_API_TOKEN`, the Cloudflare token CI deploys with. Part of [[Third-Party Secret Rotation]].

## Prerequisites

`gh` is signed in with admin rights on the repo.

## Rotate

Issued in the Cloudflare dashboard (My Profile, API Tokens): create a new custom token with the scopes in [[Automatic Deploys Setup]]. Create the new token before deleting the old one so no deploy fails in between.

Profile `passbook-ci-token` defines `CLOUDFLARE_API_TOKEN` (the new CI token only) and `CLOUDFLARE_ACCOUNT_ID`. It is separate from `passbook-owner` and from `wrangler login`, so the operator's own credential is never the one checked or set here.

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
