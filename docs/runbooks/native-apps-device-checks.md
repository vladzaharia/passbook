---
tags: runbook, apps, ios, android, device-checks
confirm: true
---
# Native apps: device checks

Owner only. Hardware checks for the iOS and Android PassBook apps. Each row has one pass condition; record pass or fail with the build and device.

## Parameters

`IOS_DEVICE` is the device name or UDID from `xcrun devicectl list devices`. `ANDROID_SERIAL` is set when more than one device is attached. `APK` is the path of the APK to install.

```sh name=set-params confirm=no
export IOS_DEVICE="${IOS_DEVICE:-}"
export ANDROID_SERIAL="${ANDROID_SERIAL:-}"
export APK="${APK:-}"
export APP_ID="${APP_ID:-im.plrs.passbook.reader}"
```

## 1. Builds under test

iOS: the current TestFlight build, installed from the TestFlight app. Cut one with [[Release iOS TestFlight]]. Bundle id `mobile.passbook.scanner`.

```sh name=list-ios-devices confirm=no
xcrun devicectl list devices
```

An unsigned local build does not run on a device. For a development build, archive with `ios/scripts/build.sh`, then install the app it exports.

```sh name=install-ios confirm="Install the app bundle at IOS_APP on IOS_DEVICE?"
: "${IOS_DEVICE:?run the params block first}" && : "${IOS_APP:?set IOS_APP to the exported .app path}" && xcrun devicectl device install app --device "$IOS_DEVICE" "$IOS_APP"
```

Android: a signed release APK from the GitHub release (see [[Release Android Reader]]), or a debug build. The debug build is package `im.plrs.passbook.reader.debug` and signs in only against `https://10.0.2.2:8443`, so use it for emulators and dev servers, not for the owner's org.

```sh name=build-android-debug confirm=no
cd android && ./gradlew :app:assembleDebug && ls app/build/outputs/apk/debug/
```

```sh name=install-android confirm="Install the APK at APK on the attached Android device (replaces the installed build)?"
: "${APK:?set APK to the .apk path}" && adb install -r "$APK" && adb shell am start -n "$APP_ID/.MainActivity"
```

| Check | Pass condition |
| --- | --- |
| Installed iOS build | TestFlight shows the build number from the release run |
| Installed Android build | `versionName` below matches the release tag |

```sh name=android-version confirm=no
adb shell dumpsys package "$APP_ID" | grep -E "versionName|versionCode"
```

## 2. NFC key jobs (blank keying)

Console, Key tags, on a device paired as Scanner or Operator. Use a blank NTAG 424 DNA each time. Transports: iPhone built-in, Android built-in, Android USB ACR1252U, Android USB ACR1552U. Run every row on each of the four.

Follow the shell during a job:

```sh name=logcat-app confirm=no
adb logcat -c && adb logcat -s PassBook:V
```

| Check | Pass condition |
| --- | --- |
| Key job completes | Console shows the job done and the tag reads back with the org keyset |
| Read-back on iPhone built-in | Record: does it re-detect the tag without a lift (yes or no)? Decides follow-up 1b |
| Read-back on Android built-in | Record: does it need a lift and re-tap (yes or no)? Decides follow-up 1b |
| Read-back on USB ACR1252U and ACR1552U | Record: does it need a lift and re-tap (yes or no)? Decides follow-up 1b |
| Abort before the tap | The sheet or overlay closes and the job shows aborted |
| Refused on BLE (ACR1555U or any Bluetooth reader) | The Console does not offer that device for Key tags |

## 2a. NFC sheet under the camera (iPhone)

Open Read NFC on the scanner page with the camera live, so the preview runs behind the sheet.

| Check | Pass condition |
| --- | --- |
| Preview while the sheet is up | Record: does the camera preview freeze (yes or no)? |
| Cancel the sheet | The page leaves the reading state and the camera decodes a QR within 1 s |
| Sheet times out (60 s, no tag) | Same: the camera decodes again within 1 s |
| Tag read | The scan shows its verdict and the camera decodes the next QR within 1 s |
| Keyboard wedge or Bluetooth reader read while the sheet is up | Record: does the read still arrive (yes or no)? |

## 3. Screen brightness (G15)

Waits for #1555 and #1546 on main. Run only on a build that contains both.

Expected per device type: Customer screen, Monitor and Kiosk ramp. Scanner and Staff device never do.

### iPad

| Check | Pass condition |
| --- | --- |
| Customer, Monitor, Kiosk | The backlight ramps when the page sets a level, then returns on `level: null` |
| Scanner, Staff device | The backlight never changes |
| Guided Access menu or Control Center flash | Brightness returns to the user's level with no stuck dim |
| Lock and unlock | Original brightness restored on unlock |
| App switch and back inside 300 ms | Original brightness restored, no flash |
| Quit mid-ramp, relaunch | Original brightness restored at launch |
| Stage Manager with the app on an external display | The iPad's own brightness does not change; the Customer screen dims with its overlay instead |
| Kiosk changed to Scanner mid-ramp | Original brightness restored at once |

### Android

```sh name=read-brightness confirm=no
adb shell settings get system screen_brightness && adb shell settings get system screen_brightness_mode
```

```sh name=animator-off confirm="Set animator duration scale to 0 on the attached device?"
adb shell settings put global animator_duration_scale 0
```

```sh name=animator-on confirm="Restore animator duration scale to 1 on the attached device?"
adb shell settings put global animator_duration_scale 1
```

| Check | Pass condition |
| --- | --- |
| Low-end panel at the floor (level 0.05) | The screen is dim and still readable, not off |
| Wide-range OEM panel or adaptive mode | No flash to full brightness on the first ramp |
| Battery saver (animator scale 0) | The level applies at once, no ramp |
| Lock Task kiosk | Ramp works; release returns the system level |
| Multi-window | The visible kiosk keeps its level while unfocused |
| Pause and resume | Level restored on pause, reapplied on resume |

## 4. Customer display

| Check | Pass condition |
| --- | --- |
| iPhone Duo outer display, level 2 view | Shows during camera capture and clears when capture ends |
| iPhone Duo inner display, level 2 view | Shows the same view, no clipped content |
| Presentation display (Sunmi D2 or HDMI), level 2 view | Shows the Customer screen at the display's size |
| Sleep hours | The screen sleeps and wakes at the org time zone's hours, not UTC |

## 5. App identity

| Check | Pass condition |
| --- | --- |
| iOS home screen and app switcher | The name is "PassBook" |
| Android launcher and recents | The name is "PassBook" |
| iOS and Android launch screen and sign-in | The new scanner lockup shows |

## 6. General device checks

### Sign-in

| Check | Pass condition |
| --- | --- |
| iPhone | Sign-in completes and returns to the app |
| iPad | Sign-in completes and returns to the app |
| Supervised iPad in ASAM | Sign-in completes inside the single-app lock |
| Android with Auth Tab | Sign-in returns to the app with no extra tap |
| Android without Auth Tab | Sign-in returns after one tap on the return page |
| Android in Lock Task | Sign-in completes with the browser allowlisted |

### Input and displays

| Check | Pass condition |
| --- | --- |
| P400 keystroke scan | A scan from the P400 reaches the page as one scan |
| iPhone Duo posture and outer display | Layout follows the posture; the outer display appears only during capture |
| Galaxy Fold inner, cover, half-open | Layout follows each state; no clipped controls |
| Surface Duo spanned | The app spans both panes without a seam in controls |
| Pixel Tablet or Tab S split-screen | The Console or Handheld layout fits the pane |
| iPad Stage Manager with an external display | The external window shows the Customer screen |
| Each scan engine | The engine's scan reaches the page (when the hardware is available) |
| VoiceOver | Every control on the main flows is reachable and named |
| TalkBack | Every control on the main flows is reachable and named |

### Device types and locks

Change the type in the Console; never re-pair.

| Check | Pass condition |
| --- | --- |
| Each type changed to each other type on iPad | The device switches in place and keeps its pairing |
| Each type changed to each other type on Android | The device switches in place and keeps its pairing |
| Unmanaged iPad | Guided Access applies and the Console shows "Not locked" if it is off |
| Supervised iPad | The lock applies with no prompt |
| Android pinning | The lock applies and unpinning asks for the PIN |
| Android device owner | Lock Task applies with no prompt |
| Plan lapse on a kiosk | The kiosk shows the lapse screen and stays locked |
| Unpair | The device wipes, releases the lock and shows the pairing screen |
| Relaunch after a kill | The app returns to its type and lock without re-pairing |
| Battery | The level in the Console matches the device within 5 points |
| Hidden bars | Content fills the screen with `dvh`, no gap at the bottom |

Lock Task state on Android:

```sh name=lock-task-state confirm=no
adb shell dumpsys activity activities | grep -iE "lockTaskMode|mLockTaskModeState"
```

```sh name=dpm-list-owners confirm=no
adb shell dpm list-owners
```

```sh name=dpm-lock-task-policy confirm=no
adb shell dumpsys device_policy | grep -iE "lock_task|lockTask"
```
