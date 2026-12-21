# `mool-feedback` Workflow Setup Runbook

Copy `accept.yml` and `close-redact.yml` into the private `mool-feedback` repository under `.github/workflows/`.

## Required Secrets (in `mool-feedback`)

- `RELAY_ATTEST_SECRET` — 32-byte random hex secret shared **only** with the Cloudflare Worker (`wrangler secret put RELAY_ATTEST_SECRET`).
- `CLOSE_HOOK_SECRET` — shared secret for `DELETE /v1/feedback/:id/contact` (`X-Mool-Close-Secret`).
- `MOOL_BOT_APP_ID` — GitHub App ID for **Mool Bot**.
- `MOOL_BOT_PRIVATE_KEY` — PEM private key for **Mool Bot** (installed on both `mool` and `mool-feedback`).
- `RELAY_URL` — base HTTPS URL of the deployed Mool relay Worker.

## Optional Repository Variables

- `MOOL_BOT_LOGIN` — defaults to `mool-bot[bot]`.
- `MOOL_REPO` — defaults to `piyushkumarjiit/mool`.

## What `accept.yml` Does

1. Rejects any `accepted` label not applied by `MOOL_BOT_LOGIN` (removes label, comments, fails).
2. Mints a Mool Bot installation token, checks out `mool`, and fetches issue comments.
3. Calls `tools/feedback-accept/bin/feedback-accept.mjs --entries-dir mool/data/entries` to verify actor, HMAC-SHA256 attestation, `issue_number`, `<=15 min` timestamp, `data/experts.json` reviewer role, and `base_revision_id` before reading any entry file.
4. Writes the resulting entry/`data/credits.json` (or `tools/seed/requested-words.txt`), opens a Mool Bot PR on `mool`, enables auto-merge, and comments the PR link on the `mool-feedback` issue, leaving it open.

## Rulesets on `piyushkumarjiit/mool`

1. **Ruleset 1 (`ci-required`, bypass list EMPTY):** Requires `ci.yml` (`make check` + `verify-review-gate`). Mool Bot cannot bypass CI.
2. **Ruleset 2 (`review-required`, bypass list = Mool Bot App only):** Requires 1 approving review + CODEOWNERS for humans; Mool Bot opens and auto-merges verified feedback PRs (`verify-review-gate` limits them to 1-50 `data/entries/*.json` files and/or `tools/seed/requested-words.txt`, plus optional new `data/credits.json` keys that each match a `reader_feedback` provenance `source_ref` in the PR).

## Repository Settings on `piyushkumarjiit/mool`

Enable **Settings → General → Pull Requests → Allow auto-merge**. Without it `gh pr merge --auto` fails after the PR is opened; the workflow then comments the PR link on the issue and keeps the `accepted` label so the PR is not duplicated.

## Open Accept PRs

- Close the `mool-feedback` issue once its accept PR merges; closing it also triggers `close-redact.yml`.
- If an accept PR conflicts (for example two accepts on the same entry or both adding a `credits.json` key), close that PR, remove the `accepted` label from its issue, and re-accept the issue from the review UI after the earlier PR merges. Do not re-run the workflow: it reuses the old attestation, which expires after 15 minutes and points at the old base revision.

## Post-Install Smoke Test

Verify that adding the `accepted` label via the **Mool Bot** installation token triggers `accept.yml`, while a manual human label click is immediately removed with a comment.
