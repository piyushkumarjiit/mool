# mool

English ↔ Hindi common word lookup

Offline-first English to Hindi dictionary app with AI-drafted seed entries refined by human reviewers. Search in English, or type a Hindi word in Devanagari or roman letters to find the English words it translates.

## Licensing

- **Code:** Apache License, Version 2.0 ([LICENSE](LICENSE))
- **Dictionary data:** Creative Commons Attribution-ShareAlike 4.0 International ([LICENCE-DATA.txt](LICENCE-DATA.txt))
- See [NOTICE](NOTICE) for attribution notices.

## Acknowledgements

With heartfelt thanks to the Commission for Scientific and Technical Terminology (CSTT), Ministry of Education, Government of India, and the Center for Indian Language Technology (CFILT), IIT Bombay (Hindi WordNet / IndoWordNet), for their generous blessing to use their resources as reference helpers. See [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) for full acknowledgements and upstream resources.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the review process and Contributor Terms v1.

## Build & Checks

Requires Node.js 22 LTS (`>=22 <23`) and npm.

```sh
npm ci
make format
make check
node tools/verify-review-gate/bin/verify-review-gate.mjs
npm run review
npm run experts -- list   # add / set-status / list reviewers in data/experts.json
npm run bench   # search-core p95 latency on 3k/30k entries; fails if >= 50 ms
node tools/audio-pack/bin/audio-pack.mjs --clips-dir <dir> --ids <file>   # bundle the listed .m4a/.aac/.mp3 voice clips into app/assets/audio and app/src/audio/clipRegistry.ts
```

The Expo app lives in `app/` and runs offline on its bundled snapshot of the merged `data/entries/` corpus (`app/assets/snapshot/fixture.json`; refresh it and build beta releases with [docs/release-runbook.md](docs/release-runbook.md)):

```sh
npm --workspace=app run ios       # or: run android / run start
npm run test:device               # Maestro flows on an Android emulator (needs adb, maestro; see tests/device/run-local.sh)
```

Bundled voice clips play only for entries allowed by `expo.extra.voiceClips` in `app/app.json`: `"reviewed"` (default, approved entries only), `"all"`, or `"none"` (clips off and the Settings toggle hidden). Words without an eligible clip use the phone's Hindi text-to-speech.

The Cloudflare Worker feedback relay lives in `relay/` (see [relay/README.md](relay/README.md)); `make check` typechecks it and runs its tests.

Repository quality-gate configuration lives in `.no-mistakes.yaml` and `.factory/gates.yaml`.
