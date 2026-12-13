# Contributing to Mool

Thank you for helping improve Mool, an offline-first English to Hindi dictionary.

## Dual Licensing

- **Software and tooling** (all code outside `data/`): licensed under the
  **Apache License, Version 2.0** ([LICENSE](LICENSE)).
- **Dictionary data** (`data/` and published dictionary snapshots): licensed under
  **Creative Commons Attribution-ShareAlike 4.0 International**
  ([LICENCE-DATA.txt](LICENCE-DATA.txt)).

## Editorial Model & Review Process

- **AI-drafted seed entries marked unreviewed:** Lint-clean initial seed entries
  (`review_status: "ai_draft"`) may enter `data/entries/` only via admin or
  CODEOWNERS PRs and are clearly marked as unreviewed. All subsequent edits and
  reader feedback must pass schema/lint validation, the automated review gate
  (`tools/verify-review-gate`), and active reviewer approval before merge.
- **Invite-only expert editors and reviewers:** Active editors and reviewers are
  listed in `data/experts.json` after accepting Contributor Terms v1.
- **Reader feedback:** Any reader may propose corrections from the app; invited
  reviewers verify and accept those suggestions before they are merged.

## Contributor Terms v1

All dictionary data contributions (direct PRs, issue suggestions, and reviews)
are accepted only under **Contributor Terms v1**:

1. "I license my contribution under CC BY-SA 4.0."
2. "It is my own work or from a CC BY-SA-compatible source I name in the change summary."
3. "It is not copied wholesale from copyrighted dictionaries (e.g., Shabdkosh, Oxford, Bahri) or third-party glossaries."

Checking a single standard term against CSTT or IIT Bombay Hindi WordNet is welcomed with their blessing, while wholesale copying of glosses or definitions remains prohibited.

## Pull Requests

- Keep each PR focused on one concern and within the repository diff cap.
- Include a changelog fragment under `changelog.d/` when modifying code under
  `packages/`, `tools/`, `relay/`, or `app/src/` (see `changelog.d/README.md`).
- Run local lint and test checks before requesting review.
