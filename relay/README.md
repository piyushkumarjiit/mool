# Mool relay

Cloudflare Worker that accepts anonymous dictionary feedback and files it as GitHub issues through the Mool Bot GitHub App.

## Required secrets

`MOOL_BOT_APP_ID`, `MOOL_BOT_PRIVATE_KEY` (PKCS#1 or PKCS#8 PEM), `MOOL_BOT_INSTALLATION_ID`, `CLOSE_HOOK_SECRET`, and `IP_HASH_SALT` (at least 16 characters). `MOOL_FEEDBACK_REPO` is a plain var in `wrangler.toml`. If any of these is missing, `POST /v1/feedback` answers `503` without writing anything.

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
