---
tags: runbook, release, apps, incident, android, ios
confirm: true
---
# Pull App Build

Owner only. Agents never deploy (AGENTS.md); a tag push or workflow dispatch starts a release.

Use when a shipped native build is bad: a crash, a wrong signing or bundle id, a leaked secret in the binary, a scanner that mis-admits. Order: stop new installs everywhere, then ship a fixed build with a higher version, then deal with what is already installed. Stopping distribution does not remove installed copies.

## Prerequisites

- `gh` signed in with release and workflow rights; `git` with push rights.
- Access to App Store Connect (TestFlight) and the Google Play Console.
- Release notes, workflows and secrets: [[Release Android Reader]], [[Release iOS AltStore]], [[Release iOS TestFlight]], [[Refresh App Feeds]], [[Play Console Setup]], [[TestFlight Setup]].

## Parameters

Versions without the tag prefix, as `X.Y.Z`. Set the one that is bad; leave the other empty.

```sh name=set-params confirm=no
export ANDROID_VERSION="${ANDROID_VERSION:-}"
export IOS_VERSION="${IOS_VERSION:-}"
```

## 1. Stop the feeds

The `Apps feeds` workflow publishes every non-draft `android-v*` and `ios-v*` release to the F-Droid repo, the AltStore and SideStore source, and the install page. Marking the release draft removes it from the feeds on the next feed run and is reversible; deleting it is not.

```sh name=draft-android confirm="Mark release android-v ANDROID_VERSION as draft (removes it from the feeds)?"
: "${ANDROID_VERSION:?run the params block first}" && gh release edit "android-v$ANDROID_VERSION" --draft
```

```sh name=draft-ios confirm="Mark release ios-v IOS_VERSION as draft (removes it from the feeds)?"
: "${IOS_VERSION:?run the params block first}" && gh release edit "ios-v$IOS_VERSION" --draft
```

Rebuild the feeds now rather than waiting for the next release:

```sh name=refresh-feeds confirm="Start the Apps feeds workflow (deploys GitHub Pages)?"
gh workflow run apps-feeds.yml --ref main
```

```sh name=watch-feeds confirm=no
gh run list --workflow apps-feeds.yml --limit 3
```

If the build is compromised (a secret in the binary), delete the release instead, so the files are gone from GitHub too:

```sh name=delete-release norun confirm="Delete the GitHub release and its tag for TAG? This cannot be undone."
gh release delete "$TAG" --cleanup-tag
```

## 2. Stop TestFlight

No script in the repo expires a build (`ios/scripts/asc-testflight.sh` only uploads and assigns). In App Store Connect: Apps, PassBook, TestFlight, Builds, the build, Expire Build. Testers keep a build already installed until it expires; an expired build stops opening for them.

## 3. Stop the Play rollout

Play Console: the Reader app, Testing, Internal testing, the release, Halt rollout or create a new release over it. The workflow uploads to the internal track only (`track: internal`), so no production rollout exists to halt. A release uploaded as a draft is not live; discard it.

## 4. Ship a fixed build

Revert or fix on `main`, with the gate green, then raise the version. Android clients (F-Droid, Obtainium, Play) do not downgrade, so the fix needs a higher `versionCode` in `android/app/build.gradle` (and a new `versionName`); an iOS fix gets a new build number from the workflow run (`ios/scripts/version.sh`); use a higher `X.Y.Z` when installs must show a new version. Then release the fix by the normal path:

- Android: [[Release Android Reader]] (tag `android-vX.Y.Z`, uploads the AAB to the Play internal track, then feeds follow).
- iOS sideload: [[Release iOS AltStore]] (tag `ios-vX.Y.Z`).
- iOS TestFlight: [[Release iOS TestFlight]] (dispatch with the new version).

## 5. Installed copies

- Paired scanners keep their sessions on any build. If the bad build mis-admits or leaks a credential, revoke the scanners that ran it: `POST /api/v1/scanners/{id}/revoke`, or console, Scanning, the scanner, Revoke. Pair again on the fixed build. The audit log names the devices ([[Tenant Incident]], step 2).
- A leaked credential in the binary is rotated at its source; the runbooks for keys are [[Signing Key Compromise]] and [[Google Key Compromise]].

## 6. Verify

The feeds no longer list the build:

```sh name=verify-feeds confirm=no
gh release list --limit 10 --json tagName,isDraft --jq '.[] | select(.tagName | test("^(android|ios)-v")) | [.tagName, .isDraft] | @tsv'
```

Check the replacement IPA's provenance (AltStore cannot):

```sh name=verify-ipa-attestation confirm=no
: "${IOS_VERSION:?set the fixed iOS version}" && d="$(mktemp -d)" && gh release download "ios-v$IOS_VERSION" --pattern '*.ipa' --dir "$d" && gh attestation verify "$d"/*.ipa --repo vladzaharia/passbook
```

Then open the install page and confirm the fixed build is the newest entry ([docs/operations.md](../operations.md#app-distribution) lists the URLs), and in App Store Connect and Play Console that the bad build shows expired or halted.

## Gaps

- No App Store release path exists in the repo (TestFlight only); there is no store build to pull or replace there.
- No script expires a TestFlight build or halts a Play release; both are dashboard steps.
- Installed copies cannot be recalled: sideloaded IPAs, F-Droid, Droid-ify and Obtainium installs, and files already downloaded stay until the user updates. Only the fix, a scanner revoke, or a server-side refusal reaches them.
- No server-side minimum app version exists to refuse an old build.
