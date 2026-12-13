# Mool Relay Deploy Runbook

Never commit real keys, tokens, or secrets to this repository.

## 1. GitHub Setup

1. Create a **private** repo `piyushkumarjiit/mool-feedback` with labels: `feedback`, `accepted`, `rejected`, `reason:wrong_word`, `reason:spelling`, `reason:gender`, `reason:example`, `reason:better_word`, `reason:new_word`, `reason:other`.
2. Create one GitHub App named **Mool Bot** with `Issues: Read & write` on `mool-feedback` and `Contents: Read & write`, `Pull requests: Read & write` on `mool`. Install it on both repos and note the App ID, Installation ID, and PEM private key.
3. Set `mool-feedback` Actions secrets: `RELAY_ATTEST_SECRET`, `CLOSE_HOOK_SECRET`, `RELAY_URL`, `MOOL_BOT_APP_ID`, `MOOL_BOT_PRIVATE_KEY`, `MOOL_BOT_INSTALLATION_ID`.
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

1. Confirm unauthenticated `GET /v1/review/queue` returns `401`.
2. Enroll captain's phone via **Settings -> Reviewer sign-in -> Admin setup** (`POST /v1/auth/admin-bootstrap`).
3. Confirm `GET /v1/auth/me` and `GET /v1/review/queue` return `200` with `Authorization: Bearer <device_token>`.
4. Optional hardening: `wrangler secret delete ADMIN_BOOTSTRAP_SECRET --config relay/wrangler.toml`.
5. Note: `POST /v1/feedback` returns `409` with `Retry-After: 30` for a concurrent duplicate `client_ref`; retry with the same `client_ref`.

## 4. Lost-Admin-Phone Recovery

If another admin device is enrolled, revoke the lost device from **Settings -> Manage reviewers**. Otherwise run:

```sh
wrangler d1 execute mool-relay --remote \
  --command "SELECT id, reviewer_handle, label, created_at FROM reviewer_devices WHERE role='admin' AND revoked_at IS NULL;"
wrangler d1 execute mool-relay --remote \
  --command "UPDATE reviewer_devices SET revoked_at=unixepoch(), revoked_by_handle='cli-recovery' WHERE id='<LOST_DEVICE_ID>';"
```

Optionally rotate `ADMIN_BOOTSTRAP_SECRET` via `wrangler secret put` and enroll the replacement phone.
