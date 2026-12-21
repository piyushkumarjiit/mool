# `mool-feedback` Workflow Setup Runbook

Copy only `accept-batch.yml` and `close-redact.yml` into the private `mool-feedback` repository under `.github/workflows/`. If upgrading an existing install, delete `.github/workflows/accept.yml` — the per-issue accept workflow has been retired.

In the public `mool` repository, `.github/workflows/close-feedback-on-merge.yml` handles closing listed `mool-feedback` issues when a Mool Bot batch PR merges (or rolling back `batched` + `accepted` labels if closed unmerged).

## Required Secrets

### In `mool-feedback`

- `RELAY_ATTEST_SECRET` — 32-byte random hex secret shared **only** with the Cloudflare Worker (`wrangler secret put RELAY_ATTEST_SECRET`).
- `CLOSE_HOOK_SECRET` — shared secret for `DELETE /v1/feedback/:id/contact` (`X-Mool-Close-Secret`).
- `MOOL_BOT_APP_ID` — GitHub App ID for **Mool Bot**.
- `MOOL_BOT_PRIVATE_KEY` — PEM private key for **Mool Bot** (installed on both `mool` and `mool-feedback`).
- `RELAY_URL` — base HTTPS URL of the deployed Mool relay Worker.

### In `mool` (for `close-feedback-on-merge.yml`)

- `MOOL_BOT_APP_ID` — GitHub App ID for **Mool Bot**.
- `MOOL_BOT_PRIVATE_KEY` — PEM private key for **Mool Bot**.

## Optional Repository Variables

### In `mool-feedback`

- `MOOL_BOT_LOGIN` — defaults to `mool-bot[bot]`.
- `MOOL_REPO` — defaults to `piyushkumarjiit/mool`.
- `BATCH_POLICY` — defaults to `daily_all` (supported: `daily_all`, `daily_per_reviewer`, `per_reviewer_session`, `immediate`).

### In `mool`

- `MOOL_BOT_LOGIN` — defaults to `mool-bot[bot]`.
- `MOOL_FEEDBACK_REPO` — defaults to `<github.repository_owner>/mool-feedback`.

## What `accept-batch.yml` Does

1. Runs on a daily schedule (`0 2 * * *`) or manually via `workflow_dispatch` (with an optional `policy` override).
2. Mints a Mool Bot installation token, checks out `mool`, and fetches open `mool-feedback` issues with the `accepted` label that do **not** yet have `batched`.
3. Resolves the actor who applied `accepted` from issue events and passes all pending issues to `tools/feedback-accept/bin/feedback-accept.mjs --batch --entries-dir mool/data/entries` (48-hour default attestation window).
4. For any isolated issue that fails verification (bad actor, expired/invalid HMAC, stale `base_revision_id`, or duplicate entry in the same batch), removes `accepted` and posts the rejection comment without blocking the rest of the batch.
5. Opens combined PR(s) on `mool` (up to 50 entries per PR, plus `data/credits.json` and `tools/seed/requested-words.txt` as needed) with a `<!-- mool-batch-issues: ... -->` trailer, applies `batched` to the queued `mool-feedback` issues, and comments the PR URL.
6. If **any** entry in a batch PR changes meaning, skips `gh pr merge --auto` and adds the `needs-second-expert` label so the entire PR waits for a second expert or admin approval. Otherwise enables `--auto --squash`.

## What `close-feedback-on-merge.yml` Does

1. Triggers on `pull_request` `closed` in `mool` for PRs authored by `MOOL_BOT_LOGIN`.
2. Parses `<!-- mool-batch-issues: ... -->` from the PR body.
3. If merged: closes every listed `mool-feedback` issue (which triggers `close-redact.yml` to delete D1 contact emails).
4. If closed without merging: removes `batched` and `accepted` from every listed `mool-feedback` issue and posts a rollback comment so reviewers can re-accept.

## Rulesets on `piyushkumarjiit/mool`

1. **Ruleset 1 (`ci-required`, bypass list EMPTY):** Requires `ci.yml` (`make check` + `verify-review-gate`). Mool Bot cannot bypass CI.
2. **Ruleset 2 (`review-required`, bypass list = Mool Bot App only):** Requires 1 approving review + CODEOWNERS for humans; Mool Bot opens and auto-merges verified non-meaning-changing feedback PRs (`verify-review-gate` limits them to 1-50 `data/entries/*.json` files and/or `tools/seed/requested-words.txt`, plus optional new `data/credits.json` keys that each match a `reader_feedback` provenance `source_ref` in the PR).

## Repository Settings on `piyushkumarjiit/mool`

Enable **Settings → General → Pull Requests → Allow auto-merge**. Without it `gh pr merge --auto` fails after the PR is opened.

## Post-Install Smoke Test

1. Trigger `accept-batch.yml` via `workflow_dispatch` with one `accepted` issue and confirm it opens a PR with `<!-- mool-batch-issues: ... -->` and applies `batched` to the issue.
2. Confirm a manual human `accepted` label is stripped with a comment during the batch run while valid bot-accepted issues still batch normally.
