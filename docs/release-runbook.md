# Mool Beta Release Runbook

## 1. Refresh the bundled offline snapshot

Before building a beta or release binary, bundle the latest merged `data/entries/` corpus into `app/assets/snapshot/fixture.json`. Pass the number of the newest published `data-vN` tag as `--version`, so fresh installs do not re-download an identical snapshot over the air (if no `data-v*` tag exists yet, use `1`):

```bash
git fetch --tags
LATEST_DATA_VERSION="$(git tag -l 'data-v*' | sed -n 's/^data-v\([0-9][0-9]*\)$/\1/p' | sort -n | tail -n 1)"
./tools/snapshot/bin/snapshot.mjs \
  --version "${LATEST_DATA_VERSION:-1}" \
  --out /tmp/mool-snapshot-out \
  --app-bundle app/assets/snapshot/fixture.json
```

Verify the bundled snapshot and offline search tests pass:

```bash
make check
```

## 2. Android preview APK (`$0`)

`app/eas.json` configures the `preview` profile with `distribution: "internal"` and `android.buildType: "apk"`:

```bash
cd app
eas build --profile preview --platform android
```

- Install on a test device with `adb install -r <path-to-apk>` and verify first launch works 100% offline with all bundled words searchable.
- Every subsequent APK update must be signed with the same release keystore so Android allows in-place upgrades.

### Google Play closed test & production (`.aab`)

`app/eas.json` configures the `production` profile with `android.buildType: "app-bundle"`:

```bash
cd app
eas build --profile production --platform android
eas submit --platform android
```

Upload the resulting `.aab` to Google Play Console (closed test track first if the Play account requires the 14-day / 12-tester closed-test gate, then production).

## 3. iOS TestFlight (`$99/yr` Apple Developer Program)

`app/app.json` sets `ios.bundleIdentifier: "org.mool.dictionary"`, `ios.buildNumber`, and `ios.infoPlist.ITSAppUsesNonExemptEncryption: false` (Mool uses only standard HTTPS/TLS and OS secure storage).

```bash
cd app
eas build --profile production --platform ios
eas submit --platform ios
```

Increment `ios.buildNumber` and `android.versionCode` in `app/app.json` for each new store build. When bumping the user-facing version, change `expo.version` in `app/app.json` and `version` in `app/package.json` together: Settings displays the `app/package.json` version. Before each App Store submission, verify that the built iOS archive's `PrivacyInfo.xcprivacy` covers Apple Required Reason APIs for current dependencies (such as `@react-native-async-storage/async-storage` for `UserDefaults` and `expo-file-system` / `react-native` for file timestamps, whether bundled by those dependencies or declared via `ios.privacyManifests` in `app/app.json`) as well as any newly added native dependencies.

## 4. Store privacy labels (must match `PRIVACY.md`)

`PRIVACY.md` is the only source for App Store Privacy and Google Play Data Safety declarations. Fill in both store forms from its **What stays on your phone**, **What leaves your phone, and when**, and **Never collected** sections, declaring every field listed there, including:

- Dictionary update checks (`manifest.json`) and snapshot downloads from GitHub Releases, with no personal identifiers.
- Feedback submissions: entry ID, headword, sense ID, reason, optional fix text, app/snapshot version, platform, and optional name/email (unless anonymous).
- Reviewer invites: the invite code and platform sent to the Mool relay, and the revocable device token, reviewer handle, display name, and role kept in `expo-secure-store`.

Re-read `PRIVACY.md` before every store submission; if it has changed, update the store declarations to match.
