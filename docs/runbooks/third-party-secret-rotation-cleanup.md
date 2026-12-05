---
tags: runbook, secrets, rotation, cleanup
confirm: true
---
# Third-Party Secret Rotation Cleanup

After the new Play service account key works and the old key is deleted in Google Cloud ([[Third-Party Secret Rotation]], section 3). Deletes the local key file.

```sh name=set-params confirm=no
export PLAY_SERVICE_ACCOUNT_FILE="${PLAY_SERVICE_ACCOUNT_FILE:-}"
```

```sh name=delete-service-account-file confirm="Delete the local service account key file?"
: "${PLAY_SERVICE_ACCOUNT_FILE:?set the file path in the params block}" && rm -P "$PLAY_SERVICE_ACCOUNT_FILE"
```
