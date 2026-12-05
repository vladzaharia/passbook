---
tags: runbook, release, android, apps
confirm: true
env:
  ANDROID_READER_CERT_SHA256: 6326e93c1ba6ae7339d9bef3e0f44c645cc6293e9a3c1d7fb0a63cfd10871d8a
---
# Release Android Reader

Owner only. Agents never deploy (AGENTS.md); a tag push starts a release workflow.

Use to ship a new PassBook Reader. Tag `android-vX.Y.Z` from `main`: the `Android Reader` workflow builds the signed APK, AAB and checksums and attaches them to the GitHub release. The AAB goes to Play internal testing when the `PLAY_SERVICE_ACCOUNT_JSON` secret is set. The `Apps feeds` workflow follows and republishes the F-Droid repo ([[Refresh App Feeds]]).

## Prerequisites

- `gh` and `git` signed in with push rights.
- Repo secrets `ANDROID_READER_KEYSTORE_B64` and `ANDROID_READER_SIGNING_PASSWORD` exist. Play first-time setup: [[Play Console Setup]].
- `main` is green.
- Android SDK build-tools 35.0.0 (`apksigner`) and a JDK on this machine.

## Parameters

Version without the `android-v` prefix, as `X.Y.Z`.

```sh name=set-params confirm=no
export ANDROID_VERSION="${ANDROID_VERSION:-}"
```

## 1. Tag and push

```sh name=tag-release confirm="Tag origin/main with the android release tag in ANDROID_VERSION and push it (starts the release build)?"
: "${ANDROID_VERSION:?run the params block first}" && git fetch -q origin && git tag "android-v$ANDROID_VERSION" origin/main && git push origin "android-v$ANDROID_VERSION"
```

## 2. Watch the run

```sh name=watch-run confirm=no
gh run list --workflow android.yml --limit 3
```

## 3. Verify the release

Lists the release assets: APK, AAB and checksums.

```sh name=verify-release confirm=no
: "${ANDROID_VERSION:?run the params block first}" && gh release view "android-v$ANDROID_VERSION" --json assets --jq '.assets[].name'
```

## 4. Verify the signer

Checks the release APK's signing certificate against the SHA-256 pinned in this note's `env:`. The pin was first read from the public release `android-v0.2.4`, so it proves nothing until the owner has confirmed it against the keystore (first block below). It changes only when the signing key does: update it here in the same change.

The pin is the certificate of the key that signs the GitHub release APK, which is the keystore in `ANDROID_READER_KEYSTORE_B64`. The Play AAB is re-signed by Play App Signing when that is on: its app-signing certificate SHA-256 is under Play Console, Release, Setup, App signing, and is a different value that this pin does not cover.

Owner step, once and after any key change. Fill in the keystore path and alias, then compare the printed SHA-256 with `ANDROID_READER_CERT_SHA256`. Stop and do not use the pin if they differ.

```sh name=confirm-pin confirm=no
export KEYSTORE_PATH="${KEYSTORE_PATH:-}" KEY_ALIAS="${KEY_ALIAS:-}" && : "${KEYSTORE_PATH:?set the keystore path}" "${KEY_ALIAS:?set the key alias}" && keytool -list -v -keystore "$KEYSTORE_PATH" -alias "$KEY_ALIAS" | grep -F "SHA256:" && echo "pinned: $ANDROID_READER_CERT_SHA256"
```

The fingerprint is colon-separated upper case; the pin is the same digits lower case without colons.

```sh name=verify-signer confirm=no
: "${ANDROID_VERSION:?run the params block first}" && : "${ANDROID_READER_CERT_SHA256:?pin missing}" && export VERIFY_DIR="$(mktemp -d)" && gh release download "android-v$ANDROID_VERSION" --pattern '*.apk' --dir "$VERIFY_DIR" && "${ANDROID_HOME:-$HOME/Library/Android/sdk}/build-tools/35.0.0/apksigner" verify --print-certs "$VERIFY_DIR/passbook-reader-$ANDROID_VERSION.apk" > "$VERIFY_DIR/certs.txt" && cat "$VERIFY_DIR/certs.txt" && grep -qiF "Signer #1 certificate SHA-256 digest: $ANDROID_READER_CERT_SHA256" "$VERIFY_DIR/certs.txt" && echo "signer matches the pinned certificate"
```

Success prints the certificate lines, then `signer matches the pinned certificate`. A mismatch ends silently after the certificate lines: do not publish the feed.
