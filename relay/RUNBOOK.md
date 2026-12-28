# Mool Relay Deploy Runbook

Never commit real keys, tokens, or secrets to this repository.

## 1. GitHub Setup

1. Create a **private** repo `piyushkumarjiit/mool-feedback` with labels: `feedback`, `accepted`, `rejected`, `reason:wrong_word`, `reason:spelling`, `reason:gender`, `reason:example`, `reason:better_word`, `reason:new_word`, `reason:other`, `app-problem`.
2. Create one GitHub App named **Mool Bot** with `Issues: Read & write` on `mool-feedback` and `Contents: Read & write`, `Pull requests: Read & write` on `mool`. Install it on both repos and note the App ID, Installation ID, and PEM private key.
3. Install the `mool-feedback` workflows and their Actions secrets per [`tools/feedback-accept/workflows/RUNBOOK.md`](../tools/feedback-accept/workflows/RUNBOOK.md).
4. Set two branch rulesets on `mool`: `ci-required` (`ci.yml` required, empty bypass list) and `review-required` (1 approving review + CODEOWNERS, bypass = Mool Bot only).

## 2. Cloudflare D1 & Secrets

```sh
wrangler login
wrangler d1 create mool-relay
# Put the returned database_id into relay/wrangler.toml
wrangler d1 execute mool-relay --remote --file=relay/migrations/0001_init.sql
```

Generate random 32-byte hex values with `openssl rand -hex 32` (`IP_HASH_SALT` must be ≥ 16 chars; `RELAY_ATTEST_SECRET` and `CLOSE_HOOK_SECRET` must match `mool-feedback`):

```sh
for s in MOOL_BOT_APP_ID MOOL_BOT_PRIVATE_KEY MOOL_BOT_INSTALLATION_ID \
         CLOSE_HOOK_SECRET IP_HASH_SALT TOKEN_PEPPER \
         RELAY_ATTEST_SECRET ADMIN_BOOTSTRAP_SECRET; do
  wrangler secret put "$s" --config relay/wrangler.toml
done
```

## 3. Deploy & Smoke Test

```sh
wrangler deploy --config relay/wrangler.toml
```

- Ensure the `app-problem` label exists in `piyushkumarjiit/mool-feedback` before deploying, and never deploy a relay older than this commit (older relays reject `app_problem` with `400`).
- Emergency off switch for `POST /v1/feedback`: remove `CLOSE_HOOK_SECRET` (`wrangler secret delete CLOSE_HOOK_SECRET --config relay/wrangler.toml`) so feedback submissions return `503`; restore the same value with `wrangler secret put CLOSE_HOOK_SECRET --config relay/wrangler.toml` to re-enable.

### 3.1 Prerequisite — Admin in `data/experts.json`

Confirm your `role: "admin"` entry is merged on `main` before enrolling your phone (otherwise `POST /v1/auth/admin-bootstrap` returns `403`):

```sh
npm run experts -- add --handle piyush --name "Piyush K." --role admin --github piyushkumarjiit
```

Open and merge the PR, then wait up to ~5 minutes for `raw.githubusercontent.com` CDN propagation. Also confirm unauthenticated `GET /v1/review/queue` returns `401`.

### 3.2 Enroll Captain's Phone

Open Mool on your phone → **Settings → About → Reviewer sign-in → Admin setup**, enter your `handle` and `ADMIN_BOOTSTRAP_SECRET`, and tap **Enroll this device** (`POST /v1/auth/admin-bootstrap`).

### 3.3 Verify In-App

Confirm **Settings** now shows **Reviewer → Signed in as `<name>` (`@<handle> · Admin`)**, **Manage reviewers** loads your admin card with **This device**, and **Review feedback** opens without error.

### 3.4 Optional Hardening & Retry Note

- Optional: `wrangler secret delete ADMIN_BOOTSTRAP_SECRET --config relay/wrangler.toml`.
- Note: `POST /v1/feedback` returns `409` with `Retry-After: 30` for a concurrent duplicate `client_ref`; retry with the same `client_ref`.

## 4. Lost-Admin-Phone Recovery

If another admin device is enrolled, revoke the lost device from **Settings -> Manage reviewers**. Otherwise run:

```sh
wrangler d1 execute mool-relay --remote \
  --command "SELECT id, reviewer_handle, label, created_at FROM reviewer_devices WHERE role='admin' AND revoked_at IS NULL;"
wrangler d1 execute mool-relay --remote \
  --command "UPDATE reviewer_devices SET revoked_at=unixepoch(), revoked_by_handle='cli-recovery' WHERE id='<LOST_DEVICE_ID>';"
```

Optionally rotate `ADMIN_BOOTSTRAP_SECRET` via `wrangler secret put` and enroll the replacement phone.

## 5. Adding or Removing a Family Reviewer

1. **Add to `data/experts.json`:** Run [`.github/workflows/add-reviewer.yml`](../.github/workflows/add-reviewer.yml) (or tap **Add reviewer on GitHub ↗** in **Manage reviewers**, or run `npm run experts -- add --handle <slug> --name "<Name>"` locally), then open and merge the PR.
2. **Generate & share invite code:** Wait up to ~5 minutes for `raw.githubusercontent.com` CDN, open **Settings → Reviewer → Manage reviewers → Refresh**, tap **Generate code**, and tap **Share code** (e.g. WhatsApp).
3. **Reviewer redeems on phone:** The family reviewer opens **Settings → About → Reviewer sign-in**, enters `MOOL-XXXX-XXXX-XXXX`, and taps **Sign in**.
4. **Removal:** For instant device lockout, tap **Revoke** in **Manage reviewers**. For permanent registry removal, run `npm run experts -- set-status --handle <slug> --status suspended` (or `anonymized`) and merge the PR.
