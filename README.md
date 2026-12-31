# Mool

**Offline-first English ↔ Hindi dictionary by [Caldvik](https://caldvik.com/products/mool)**

Look up accurate, standard Hindi words alongside the everyday words people actually say — completely offline, with no ads, no accounts, and no tracking.

## Screenshots

<p>
  <img src="docs/screenshots/01-search-home.png" alt="Search home with Word of the day" width="200">
  <img src="docs/screenshots/02-word-detail.png" alt="Word detail: hospital" width="200">
  <img src="docs/screenshots/03-hindi-search.png" alt="Reverse Hindi search" width="200">
</p>
<p>
  <img src="docs/screenshots/04-word-detail-multi-sense.png" alt="Multi-sense word detail: water" width="200">
  <img src="docs/screenshots/05-saved-words.png" alt="Saved words" width="200">
  <img src="docs/screenshots/06-settings-dark.png" alt="Settings in dark theme" width="200">
</p>

Captured offline on a Pixel 6 emulator (API 34, 1080x2400, Android demo mode) with [tests/device/flows/capture-screenshots.yaml](tests/device/flows/capture-screenshots.yaml).

## Download

- **Google Play:** _(link once published)_
- **Apple App Store:** _(link once published)_
- **Privacy Policy:** [caldvik.com/products/mool/privacy](https://caldvik.com/products/mool/privacy) ([PRIVACY.md](PRIVACY.md))

## Features

- **100% offline-first:** Ships with 2,913 common English ↔ Hindi entries bundled on-device; optional over-the-air updates from GitHub Releases.
- **Formal Hindi & everyday speech:** Distinguishes standard written/official Hindi (**Formal Hindi**, with CSTT attestation where verified) from everyday colloquial usage (**Also heard**).
- **Search any way you type:** English, Hindi in देवनागरी, or romanized Hindi (e.g. `paani`, `bazaar`).
- **Clear reading & audio:** Devanagari typography (`Noto Sans Devanagari`) with adjustable Hindi text size, optional roman transliteration, light/dark themes, and Hindi text-to-speech.
- **Private by design:** Saved words and search history stay on your phone. No accounts, no ads, no analytics.
- **Community-improved:** Suggest fixes or new words right from the app; suggestions are verified by invited human reviewers before publishing.

## Repository Layout

- `app/` — Expo / React Native mobile app (`com.caldvik.mool`)
- `data/` — Canonical CC BY-SA 4.0 dictionary entries (`data/entries/*.json`) and reviewer registry
- `packages/` — Shared schema (`@mool/schema`), Devanagari/editorial linter (`@mool/lint`), and offline search engine (`@mool/search-core`)
- `relay/` — Cloudflare Worker for privacy-preserving reader feedback and reviewer sign-in ([relay/README.md](relay/README.md))
- `tools/` — Snapshot builder, review gate, and editorial tooling ([docs/data-model.md](docs/data-model.md))

## Local Development

Requires Node.js 22 LTS (`>=22 <23`) and npm.

```sh
npm ci
make format
make check
npm --workspace=app run ios       # or: run android / run start
npm run test:device               # Maestro flows on an Android emulator (see tests/device/run-local.sh)
```

### Maintainer Tools

- `node tools/verify-review-gate/bin/verify-review-gate.mjs` — verify editorial review-gate invariants
- `npm run review` — launch the local editorial review UI
- `npm run experts -- list` — add, update, or list reviewers in `data/experts.json`
- `npm run bench` — `@mool/search-core` p95 latency benchmark on 3k/30k entries (fails if ≥ 50 ms)
- `node tools/audio-pack/bin/audio-pack.mjs --clips-dir <dir> --ids <file>` — bundle the listed `.m4a`/`.aac`/`.mp3` voice clips into `app/assets/audio` and `app/src/audio/clipRegistry.ts`; `expo.extra.voiceClips` in `app/app.json` controls which entries play them: `"reviewed"` (default, approved entries only), `"all"`, or `"none"` (clips off and the Settings toggle hidden). Words without an eligible clip use the phone's Hindi text-to-speech.
- [docs/release-runbook.md](docs/release-runbook.md) — refresh `app/assets/snapshot/fixture.json` and build releases

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the editorial workflow and Contributor Terms v1.

## Support

For support or feedback, email [mool@caldvik.com](mailto:mool@caldvik.com).

## Acknowledgements

With heartfelt thanks to the Commission for Scientific and Technical Terminology (CSTT), Ministry of Education, Government of India, and the Center for Indian Language Technology (CFILT), IIT Bombay (Hindi WordNet / IndoWordNet), for their generous blessing to use their resources as reference helpers. See [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) for full acknowledgements and upstream resources.

## Licensing

Copyright © 2026 Caldvik LLC.

- **Code:** Apache License, Version 2.0 ([LICENSE](LICENSE))
- **Dictionary data:** Creative Commons Attribution-ShareAlike 4.0 International ([LICENCE-DATA.txt](LICENCE-DATA.txt))
- See [NOTICE](NOTICE) for attribution notices.
