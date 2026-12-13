type: added

Added the relay review proxy endpoints (`GET /v1/review/queue`, `POST /v1/review/accept` with HMAC-SHA256 `mool-accept-attested-v1` attestation comment-before-label ordering, `POST /v1/review/reject` with `mool-reject-v1` audit comment and immediate D1 contact email deletion, and `GET /v1/feedback/:id/contact`) with per-device 60/min rate limiting, plus the deployment runbook (`relay/RUNBOOK.md`).
