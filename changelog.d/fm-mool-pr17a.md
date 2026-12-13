type: added

Added the Cloudflare Worker feedback relay core (`relay/`), including the D1 schema migration for all five relay tables, atomic rate limiting and 7-day `client_ref` idempotency, 30-day TTL contact email storage with `CLOSE_HOOK_SECRET`-authenticated deletion and daily cron purge, the Mool Bot RS256 GitHub App client, and `POST /v1/feedback` / `DELETE /v1/feedback/:id/contact` handlers. Wired `relay` into root workspace typechecking without colliding with `@types/node`.
