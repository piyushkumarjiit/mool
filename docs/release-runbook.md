# Mool Beta Release Runbook

## 1. Refresh the bundled offline snapshot

Before building a beta or release binary, bundle the latest merged `data/entries/` corpus into `app/assets/snapshot/fixture.json`:

```bash
./tools/snapshot/bin/snapshot.mjs \
  --version 1 \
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

## 3. iOS TestFlight (`$99/yr` Apple Developer Program)

`app/app.json` sets `ios.bundleIdentifier: "org.mool.dictionary"`, `ios.buildNumber`, and `ios.infoPlist.ITSAppUsesNonExemptEncryption: false` (Mool uses only standard HTTPS/TLS and OS secure storage).

```bash
cd app
eas build --profile production --platform ios
eas submit --platform ios
```

Increment `ios.buildNumber` and `android.versionCode` in `app/app.json` for each new store build.

## 4. Store privacy labels (must match `PRIVACY.md`)

Both App Store Privacy and Google Play Data Safety declarations must match `PRIVACY.md`:

- **No tracking, ads, or analytics:** Zero advertising IDs, device IDs, location, crash reports, or usage telemetry.
- **On-device only:** Saved words, search history (Recent), reading preferences, and optional local profile (`name`, `email`) stay on-device.
- **Optional feedback submission:** Only when a reader explicitly submits feedback in the app are the entry/sense IDs, reason, optional fix text, app/snapshot version, platform, and optional `name`/`email` (unless anonymous) sent to the Mool relay. Email is deleted on close or after 30 days.
- **Reviewer invite code (optional):** Invited reviewers exchange a one-time code for a revocable device token stored in `expo-secure-store`.
