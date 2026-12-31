# Mool Privacy Policy

Mool is an offline-first English ↔ Hindi dictionary with no reader account, no ads, no analytics, and no tracking.

## What stays on your phone

- **Saved words** and **search history (Recent)** never leave your device.
- **Settings and reading preferences** (theme, Hindi text size, transliteration, natural voice clips, history toggle) stay on your device.
- **Your optional profile** (`name` and `email`) is stored only on your phone, never overwritten by dictionary updates, and can be cleared at any time with **Clear profile** in Settings or by uninstalling the app.

## What leaves your phone, and when

- **Dictionary updates:** When online, the app checks GitHub Releases (`manifest.json`) at most once per hour, or when you tap **Check for updates** in Settings, with no personal identifiers. If a newer dictionary is published, the app downloads that snapshot file from GitHub Releases and keeps it on your phone.
- **Feedback you choose to send:** Only when you explicitly submit a word suggestion or correction in the app does the app send the entry ID, headword, sense ID, reason, optional fix text, app/snapshot version, and platform (iOS or Android) to the Mool feedback relay.
  - **Optional name:** Sent only if you filled it in and did not toggle anonymous mode. Used only for public attribution in `data/credits.json` if your suggestion is accepted.
  - **Optional email:** Sent only if you filled it in and did not toggle anonymous mode. Used solely so a reviewer can ask a clarifying question, stored only in the relay's contact table (never in GitHub Issues, PRs, or snapshots), and automatically deleted when the feedback is closed or after 30 days.
  - **Offline:** If you are offline when you send feedback or a problem report, the app keeps it (including any name or email you entered for word feedback) on your phone and sends it automatically the next time you open or return to the app while online. While items are waiting, Settings lists them under **Queued feedback**, where you can tap **Send now** to retry or **Clear queue** to delete them without sending. It keeps at most 20 unsent items and deletes each one once the relay accepts or rejects it; uninstalling the app deletes them too.
  - **IP address:** The relay never stores your IP address. For rate limiting feedback and problem reports, it keeps only a salted hash that changes every UTC day, and deletes it the following UTC day.
  - **Duplicate prevention (`client_ref`):** Each feedback or problem-report submission generates a random per-submission UUID (`client_ref`) stored in the relay's `idempotency_keys` table for 7 days to prevent duplicate submissions, then deleted.
- **Problem reports you choose to send:** Only when you tap **Send report** in Settings does the app send your message, the app and dictionary versions, your phone’s platform, and a random report number. The app shows you all of this first. We don’t ask for your name or email. Reports are kept in a private tracker.
- **Invited reviewers (optional):** If you enter a one-time reviewer invite code in Settings, the app sends the code and your platform (iOS or Android) only to the Mool relay — no third-party account and no hardware device ID. It stores a revocable device token with your reviewer handle, display name, and role in your phone's OS secure storage (`expo-secure-store`; on iOS it is kept on this device only and is not synced or restored to another device). It deletes them immediately when you sign out, or the next time the relay reports that your access was revoked.

## Never collected

Mool never automatically collects saved words, search history, device or advertising IDs, location, crash reports, or usage analytics. Problem reports are sent only when you write and send one. Google Play and Apple may show us crash statistics from people who chose to share diagnostics in their phone's settings. Mool itself does not send them.

## Contact

For support or privacy questions, email [mool@caldvik.com](mailto:mool@caldvik.com).
