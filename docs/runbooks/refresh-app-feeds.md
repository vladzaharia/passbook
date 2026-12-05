---
tags: runbook, release, apps, fdroid, altstore
confirm: true
---
# Refresh App Feeds

Owner only. Agents never deploy (AGENTS.md).

Use to rebuild the install page and feeds by hand. The `Apps feeds` workflow downloads every `android-v*` and `ios-v*` release, builds the F-Droid repo and the AltStore source, and deploys GitHub Pages. It runs after a release and after the two release workflows (releases made with `GITHUB_TOKEN` do not fire `release`), so by hand is only needed after a fix or a failed run. The job fails if the F-Droid index key does not match `FDROID_REPO_FINGERPRINT`.

Feeds: AltStore and SideStore `altstore/source.json` (id `mobile.passbook.source`), F-Droid and Droid-ify `fdroid/repo`, both under the install page; Obtainium takes the GitHub repo URL. The install page and exact feed URLs are listed in [docs/operations.md](../operations.md#app-distribution).

Losing the F-Droid index key means everyone re-adds the repo.

## Prerequisites

`gh` signed in with permission to run workflows. Secrets `FDROID_KEYSTORE_B64`, `FDROID_KEYSTORE_PASS` and variables `FDROID_KEY_ALIAS`, `FDROID_REPO_FINGERPRINT` are set. Every APK's signature is verified.

The certificate comparison runs when the variable `ANDROID_READER_CERT_SHA256` (SHA-256 of the Android signing certificate, as in each `android-v*` release's `signature.txt`) is set; the run then fails if an APK is signed by another certificate. Without it the job shows a warning.

```sh norun
gh variable set ANDROID_READER_CERT_SHA256 --body 6326e93c1ba6ae7339d9bef3e0f44c645cc6293e9a3c1d7fb0a63cfd10871d8a
```

## 1. Dispatch

```sh name=dispatch confirm="Start the Apps feeds workflow (deploys GitHub Pages)?"
gh workflow run apps-feeds.yml --ref main
```

## 2. Watch the run

```sh name=watch-run confirm=no
gh run list --workflow apps-feeds.yml --limit 3
```
