# Seed Licence Audit

- Selected frequency branch: `wordfreq` (wordfreq)
- Branch licence: `CC-BY-SA-4.0`
- Reason: NGSL input absent
- Total headwords: 3000 (Tier 1: 1000, Tier 2: 2000)

## Pinned Sources

- **kaikki_en_wiktionary** (2026-10-30): https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl | `CC-BY-SA-4.0` | sha256=`unpinned`
- **ngsl** (1.2): https://www.newgeneralservicelist.com/word-lists | `CC-BY-SA-4.0` | sha256=`unpinned`
- **wordfreq** (3.1.1): https://files.pythonhosted.org/packages/24/61/62835c475d69872d30689f284497853fe33fe1d6dd18f57346d13305861d/wordfreq-3.1.1-py3-none-any.whl | `CC-BY-SA-4.0` | sha256=`4b1c6ecffc6198be3396d5cf871c4423ca71c907c231348d352dd54d62b97473`

## Reference Lexicon Blessings (Non-Redistributed Helpers)

- **cstt** (Commission for Scientific and Technical Terminology (CSTT) / Shabd Portal) — Ministry of Education, Government of India | https://shabd.education.gov.in/ | `LicenseRef-CSTT-Permission` | Blessing date: 2026-12-13 | Channel: Direct maintainer inquiry (word lookup/dictionary app using CSTT as helper to filter incorrect translations) | Conditions stated: None stated; voluntary thank-you acknowledgement included in repo, app, and snapshot ATTRIBUTION.md; raw glossaries not redistributed. | Redistribution: `lookup_filter_only_no_bulk_copy`
- **iitb_hindi_wordnet** (Hindi WordNet / IndoWordNet) — Center for Indian Language Technology (CFILT), IIT Bombay | https://www.cfilt.iitb.ac.in/wordnet/webhwn/ | `LicenseRef-IITB-HWN-Permission` | Blessing date: 2026-12-13 | Channel: Direct maintainer inquiry (word lookup/dictionary app using Hindi WordNet as helper to verify accurate Hindi equivalents) | Conditions stated: None stated; voluntary thank-you acknowledgement included in repo, app, and snapshot ATTRIBUTION.md; raw WordNet synsets/glosses/examples not redistributed. | Redistribution: `lookup_filter_only_no_bulk_copy`

## Local Input Archive Hashes & Official Coverage (2026-12-13)

- **wordfreq** (`wordfreq-3.1.1-py3-none-any.whl`): sha256=`4b1c6ecffc6198be3396d5cf871c4423ca71c907c231348d352dd54d62b97473` (top 6,000 English words lemmatized via `spacy:en_core_web_sm`; 4,350 unique lemmas -> 3,000 seed words)
- **kaikki_en_wiktionary** (`kaikki.org-dictionary-English.jsonl`, dump `2026-10-30`, ETag `"6ae52381-cc8420b6"`): sha256=`ce2b80e5ad1132f14cedd2f531a606e1f0c6aeab422d50515e88db13a16a59a7` (2,998 / 3,000 seed words matched in `tools/seed/kaikki-hints-v1.jsonl`)
- **iitb_hindi_wordnet** (`cfiltnlp/IWN-En` `https://raw.githubusercontent.com/cfiltnlp/IWN-En/main/data/english-hindi-linked.tsv`): sha256=`6ffcb3d94a43acc0034b8f5d1334612ce1b7811b0c41224b66993b7b2616fa07`; exported `hwn-en-hi.tsv` sha256=`dd2f473689564cc4b9d17af9f2c413cfb3a5e90a3cd960dff7797e4f3c852057` (2,442 / 3,000 seed words matched; 902 / 1,000 Tier 1; recorded in `tools/seed/official-coverage-v1.json`)
- **cstt**: bulk download unavailable at D1 time (`AI4Bharat/Indic-Glossaries` S3 mirror `glossary-dataset-cstt.zip` returned HTTP 403; `shabd.education.gov.in` has no public bulk download); `input_sha256.cstt` is `null` in `tools/seed/official-coverage-v1.json`

## Planned AI Drafting Route (Data PRs D2–D3)

- **Gateway:** LiteLLM OpenAI-compatible gateway (`$LITELLM_BASE_URL`, `MOOL_DRAFT_PROVIDER=http`)
- **Model:** `gemini-4-hydrogen` (`@draft-v3` prompt; optional retry tail on `claude-sonnet-5-5`)
- **Date:** `2026-12-13`
- **Estimated token budget:** ~3.5–4.2M input tokens, ~1.7–2.3M output tokens (~$1.50–$8 est. on `gemini-4-hydrogen`)
- **upstream terms: to be confirmed before D2** (verify that the underlying commercial API route backing `$LITELLM_BASE_URL` permits public `CC-BY-SA-4.0` redistribution before committing Data PRs D2–D3)
