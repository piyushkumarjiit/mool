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
- Problem reports: the message, app/snapshot version, platform, and random report number (`client_ref`), with no name or email (optional, for app functionality, no tracking).
- Reviewer invites: the invite code and platform sent to the Mool relay, and the revocable device token, reviewer handle, display name, and role kept in `expo-secure-store`.

Re-read `PRIVACY.md` before every store submission; if it has changed, update the store declarations to match.

## 5. Pull a word

To remove a wrong or offensive word from the published dictionary quickly, archive it with `entry-fix`:

```bash
node tools/review-ui/bin/entry-fix.mjs withdraw <word> --reviewer <handle> --reason "<reason>"
```

Open a PR with the updated `data/entries/<word>.json` file. Once the owner merges it, `publish-snapshot.yml` automatically builds and publishes a new snapshot without the archived word.

To put a withdrawn word back later:

```bash
node tools/review-ui/bin/entry-fix.mjs restore <word> --revision <revision-id> --reviewer <handle> [--reviewed]
```

If the chosen revision was an `ai_draft`, the schema cannot return it to draft; restoring it marks the AI text as **approved** in `--reviewer`'s name, so `--reviewed` is required.

## 6. Undo a word release

Phones only accept a higher snapshot `latest_version`, so undoing a bad release means publishing an earlier `data-vN` tag's `data/entries/` under a new version number:

1. Disable `accept-batch.yml` in `mool-feedback`:
   ```bash
   gh workflow disable accept-batch.yml -R piyushkumarjiit/mool-feedback
   ```
2. Run the snapshot workflow from `main` with `data_ref` pointing at the last good `data-vN` tag. Never choose a release that was itself an undo; its notes name the original tag, use that one:
   ```bash
   gh workflow run publish-snapshot.yml -R piyushkumarjiit/mool --ref main -f data_ref=data-vN -f dry_run=false
   ```
3. Check that `latest-data/manifest.json` shows the new `latest_version` and the expected `entry_count`.
4. Keep `accept-batch` disabled and merge no `data/**` PR until a repair PR on `main` brings every changed word back (revert revisions; withdraw words that were added). Drafts that the bad release approved can only return as approved (requiring `--reviewed` in `entry-fix restore`), or must be fixed one by one. Merging anything else first republishes the bad words.

## 7. Urgent app fix

If one word triggers the fault, withdraw it (section 5) and skip the stores. Because `expo-updates` is absent, every code fix must go through the stores:

1. **Stop the spread.** Play: Production → Manage rollout → **Halt rollout**. App Store: **Pause Phased Release**. Neither returns people who already updated to the old version; they need the fix.
2. **Fix** with a test that fails first, and merge.
3. **Raise numbers** in `app/app.json`: `android.versionCode` +1, `ios.buildNumber` +1, and `expo.version` together with `version` in `app/package.json` (section 3).
4. **Refresh the built-in words** (section 1), run `make check`, then `eas build` and `eas submit` with the `production` profile for each platform.
5. **Roll out:** crash fixes to everyone at once. Normal updates: Play 20%, then 100% after a quiet day; App Store phased release.
