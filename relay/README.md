# Mool relay

Cloudflare Worker that accepts anonymous dictionary feedback and files it as GitHub issues through the Mool Bot GitHub App. It also signs in invited reviewers with owner-issued invite codes and proxies their review actions to the feedback repository. Deployment steps are in [RUNBOOK.md](RUNBOOK.md).

## Required secrets

`MOOL_BOT_APP_ID`, `MOOL_BOT_PRIVATE_KEY` (PKCS#1 or PKCS#8 PEM), `MOOL_BOT_INSTALLATION_ID`, `CLOSE_HOOK_SECRET`, and `IP_HASH_SALT` (at least 16 characters). `MOOL_FEEDBACK_REPO` is a plain var in `wrangler.toml`. If any of these is missing, `POST /v1/feedback` answers `503` without writing anything.

The `/v1/auth/*` and `/v1/admin/*` endpoints also need `TOKEN_PEPPER` and answer `503` without it. `ADMIN_BOOTSTRAP_SECRET` is optional; while it is unset, `POST /v1/auth/admin-bootstrap` answers `403`.

The `/v1/review/*` endpoints need `TOKEN_PEPPER`, `IP_HASH_SALT`, and the Mool Bot configuration; `POST /v1/review/accept` also needs `RELAY_ATTEST_SECRET`. Each answers `503` while a requirement is missing.

## `POST /v1/feedback`

| Status | Body                                          | Client action                                                                                                   |
| ------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `202`  | `{"id":"feedback:…"}`                         | Done. The GitHub issue exists. Retrying the same `client_ref` within 7 days returns the same `id`.              |
| `400`  | `{"error":…}`                                 | Permanent. The payload is invalid; do not retry.                                                                |
| `413`  | `{"error":"Too large"}`                       | Permanent. The body exceeds 4 KB.                                                                               |
| `409`  | `{"error":"In progress"}` + `Retry-After: 30` | Retry later with the **same** `client_ref`. An earlier request with this `client_ref` is still being processed. |
| `429`  | `{"error":"Rate limited"}` + `Retry-After`    | Retry after the given seconds with the same `client_ref`.                                                       |
| `503`  | `{"error":"Unavailable"}`                     | Retry later with the same `client_ref`. Failed attempts do not use rate-limit quota.                            |

The issue body is a single JSON object. The characters ``@ # ! [ ] < > ` * _ | ~ & .`` are written as JSON `\uXXXX` escapes and `/` as `\/`, so GitHub renders no mentions, `#` issue references, images, links, autolinked `scheme://` URLs or `www.` hosts, HTML, or emphasis; `JSON.parse` returns the original strings.

## `DELETE /v1/feedback/:id/contact`

Requires `X-Mool-Close-Secret: <CLOSE_HOOK_SECRET>`. Returns `200`, `400` (malformed id), `401`, or `404`.

## Review endpoints

All require `Authorization: Bearer <device_token>` of an eligible reviewer or admin and share a limit of 60 requests per device per minute (`429` with `Retry-After`).

| Endpoint                       | Purpose                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/review/queue`         | Returns `{items: [{issue_number, created_at, feedback}]}` for the 50 oldest open `feedback` issues, skipping any labeled `accepted` or `rejected`. `feedback` never contains the email, only `has_email`.                                                                                                                                 |
| `POST /v1/review/accept`       | Body `{issue_number, accept}` where `accept` is a [`mool-accept-v1`](../docs/data-model.md) payload. Posts a signed `mool-accept-attested-v1` comment and only then adds the `accepted` label. `409` when the issue is not an open, unreviewed `feedback` issue or its `feedback_id` differs; `502` when the comment or label call fails. |
| `POST /v1/review/reject`       | Body `{issue_number, feedback_id}`. Deletes the contact email first, then posts a `mool-reject-v1` audit comment, adds the `rejected` label, and closes the issue. Retrying after a partial failure finishes closing an already-`rejected` open issue. Same `409`/`502` rules as accept.                                                  |
| `GET /v1/feedback/:id/contact` | Returns `{email}` for feedback whose reader left a contact email that has not expired, otherwise `404`.                                                                                                                                                                                                                                   |

Comments posted by the relay use the same inert JSON escaping as feedback issue bodies.

## Reviewer sign-in and admin endpoints

Reviewer and admin eligibility comes from `data/experts.json` on `main` of the public `mool` repository: the handle must be `active`, have role `reviewer` or `admin`, and have accepted Contributor Terms `v1`. The relay caches the registry for 5 minutes and refreshes it on invite redemption, admin bootstrap, and every admin action; these forced refreshes send `Cache-Control: no-cache` to bypass the Cloudflare fetch cache, though `raw.githubusercontent.com` may still serve the old file for up to ~5 minutes after a merge.

| Endpoint                            | Auth                    | Purpose                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/auth/redeem`              | none                    | Body `{code, platform: "ios"\|"android", label?}`. Atomically redeems a one-time invite code (`MOOL-XXXX-XXXX-XXXX`, 60-bit Crockford base32, valid 72 hours) and returns `{device_token, device_id, handle, display_name, role}`. Unknown, used, revoked, and expired codes all return the same `401`. |
| `POST /v1/auth/admin-bootstrap`     | `bootstrap_secret`      | Body `{handle, bootstrap_secret, platform, label?}`. Issues an admin device token for an active admin handle without an invite code.                                                                                                                                                                    |
| `GET /v1/auth/me`                   | `Bearer <device_token>` | Returns the signed-in device and reviewer. `403` once the reviewer is no longer eligible.                                                                                                                                                                                                               |
| `POST /v1/auth/logout`              | `Bearer <device_token>` | Revokes the calling device.                                                                                                                                                                                                                                                                             |
| `GET /v1/admin/reviewers`           | admin bearer            | Lists eligible reviewers with their active devices and pending invites.                                                                                                                                                                                                                                 |
| `POST /v1/admin/invites`            | admin bearer            | Body `{reviewer_handle}`. Returns `201` with the plaintext `code` once; at most 10 unredeemed invites may be active (`429` otherwise).                                                                                                                                                                  |
| `POST /v1/admin/invites/:id/revoke` | admin bearer            | Revokes an unredeemed invite.                                                                                                                                                                                                                                                                           |
| `POST /v1/admin/devices/:id/revoke` | admin bearer            | Revokes a device. Returns `409` instead of revoking the last admin device of an eligible admin.                                                                                                                                                                                                         |

The relay stores only HMAC-SHA256 hashes (keyed with `TOKEN_PEPPER`) of device tokens and invite codes. Rate limits, all returning `429` with `Retry-After`: redeem 5 per IP per hour and 20 per day overall; admin bootstrap 5 per IP per hour and 10 per day overall; 30 failed bearer-token attempts per IP per hour.
