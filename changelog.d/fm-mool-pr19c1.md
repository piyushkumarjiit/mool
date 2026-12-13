type: internal

Upgrade `tools/draft` with `--mode entry` (canonical `ai_draft` entries), `mool-draft` bin entrypoint, concurrency pool, `--offset`/`--limit`, `--failed-out`, and LiteLLM/OpenAI-compatible gateway resilience (`LITELLM_BASE_URL`/`LITELLM_API_KEY`, loopback optional key, `MOOL_DRAFT_JSON_MODE=auto`, JSON fence stripping, and HTTP `429`/`5xx` backoff).
