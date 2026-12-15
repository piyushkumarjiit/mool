# Seed Data Provenance (D1)

Hand-maintained companion to the generated `LICENCE-AUDIT.md` (which `runSeedCli` overwrites). `official-coverage-v1.json` is not produced by `tools/seed/src/cli.ts`; its inputs and counts are recorded here.

## Local Input Archive Hashes & Official Coverage (2026-12-14)

- **wordfreq** (`wordfreq-3.1.1-py3-none-any.whl`): sha256=`4b1c6ecffc6198be3396d5cf871c4423ca71c907c231348d352dd54d62b97473`. Frequency input: `wordfreq.top_n_list("en", 6000)`, keep tokens where `str.isalpha()` (5,903), lemmatize each token on its own with `spacy:en_core_web_sm` (`lemma_.lower()`), keep the first occurrence of each lemma with `rank` = 1-based position in the filtered token list and `pos` from spaCy (`NOUN`/`PROPN` -> `noun`, `VERB` -> `verb`, `AUX` -> `aux`, `ADJ` -> `adjective`, `ADV` -> `adverb`, others lowercased), written as JSONL (4,288 unique lemmas).
- **kaikki_en_wiktionary** (`kaikki.org-dictionary-English.jsonl`, dump `2026-10-30`, ETag `"6ae52381-cc8420b6"`): observed sha256=`ce2b80e5ad1132f14cedd2f531a606e1f0c6aeab422d50515e88db13a16a59a7` (recorded here rather than pinned in `sources.json`, so fixture runs of the CLI against the shared manifest stay valid); 2,999 / 3,000 seed words have a hint in `tools/seed/kaikki-hints-v1.jsonl` (curated `url` has only an uppercase `URL` entry).
- **iitb_hindi_wordnet** (`cfiltnlp/IWN-En` `https://raw.githubusercontent.com/cfiltnlp/IWN-En/main/data/english-hindi-linked.tsv`): sha256=`6ffcb3d94a43acc0034b8f5d1334612ce1b7811b0c41224b66993b7b2616fa07`. Coverage: a seed word matches when it equals a lowercased, trimmed member of `english_synset_words` (comma-separated); its candidates are the distinct trimmed members of `hindi_synset` (comma-separated) across all matching rows. 2,497 / 3,000 seed words matched; 905 / 1,000 Tier 1; recorded in `tools/seed/official-coverage-v1.json`.
- **cstt**: bulk download unavailable at D1 time (`AI4Bharat/Indic-Glossaries` S3 mirror `glossary-dataset-cstt.zip` returned HTTP 403; `shabd.education.gov.in` has no public bulk download); `input_sha256.cstt` is `null` in `tools/seed/official-coverage-v1.json`

## Seed Regeneration

`npx tsx tools/seed/src/cli.ts --wordfreq <wordfreq-lemmas.jsonl> --kaikki <kaikki.org-dictionary-English.jsonl>` regenerates `seed-words-v1.jsonl`, `kaikki-hints-v1.jsonl` and `LICENCE-AUDIT.md`. Passing `--kaikki` enables the headword filter by default (`--no-headword-filter` disables it). Kaikki is indexed case-sensitively: only entries whose `word` is already lowercase contribute senses and hint glosses to a seed headword, so capitalised name, place, brand, weekday, month and nationality entries (`George`, `London`, `Microsoft`, `Monday`, `April`, `Chinese`) never make the lowercase token eligible. Frequency candidates (not curated terms) are kept only when those lowercase entries have at least one English sense with a lexical part of speech (not `name`, `character` or `symbol`) that is not an abbreviation, initialism, acronym, form-of, alt-of (including letter-case and alternative spellings such as `india` for NATO `India`), letter, heraldic (`heraldry` topic) or `Synonym of …` sense. Single letters other than `a`/`i` and i/v/x roman numerals are dropped, and two-letter tokens need at least 12 such senses. Excluded tokens are backfilled from the next most frequent eligible lemmas, so the tiers stay at 1,000 + 2,000. A token that also has a capitalised Kaikki `name` entry is kept only when a lowercase sense is not tagged rare, obsolete, archaic or dated (so `june` the dated verb is dropped while `rose` and `may` stay). Tokens listed in the reviewed `tools/seed/data/proper-name-denylist.txt` (`--denylist`; names whose lowercase senses are fringe homographs or trademarks, for example `john`, `paul`, `india`, `washington`, `peter`, `google`) and `tools/seed/stoplist-editorial.txt` (`--editorial-stoplist`; explicit profanity/vulgarity, bound prefixes such as `non`/`pre`/`anti`/`sub`/`un`/`re`/`mis`/`semi`, and informal slang such as `lol`/`wanna`/`gonna`/`gotta`, while keeping `sex`) are dropped from every tier like `stoplist-function-words.txt` entries. wordfreq case-folds its tokens, so the frequency source cannot tell lowercase use from name use; that is why name-driven tokens are handled by the Kaikki rules and the denylist.

The committed `seed-words-v1.jsonl` has not been regenerated with the editorial stoplist, because backfilling the dropped tokens would move the Tier-1/Tier-2 boundary under the entries already drafted in D2. Instead, the drafting CLI (`tools/draft/src/cli.ts`) applies the stoplist when it reads seeds: after `--offset`/`--limit` slicing, it skips any seed row whose headword is listed in `tools/seed/stoplist-editorial.txt`. `--stoplist <path>` overrides that file. So Tier-2 runs never draft rows such as `bitch`, `dick`, `sub`, `kinda`, `semi`, `porn`, `bullshit`, `bro`, `crap`, `asshole` or `lmao`, and `--offset` values still count rows of the committed seed file.

## AI Drafting Route (Data PR D2)

- **API Route:** OpenCode Go paid API plan
- **Model:** `deepseek-v4.1-flash` (`@draft-v3` prompt; 988 drafted entries kept after Neon review fixes)
- **Replacement drafts:** `disease`, `middle`, `park`, `payment` and `skin` failed the DeepSeek draft and were re-drafted by `gemini-4-hydrogen` from reviewer-specified values in the Neon D2 review (s4); they remain `ai_draft` like the other D2 entries.
- **Date:** `2026-12-14`
- **Upstream terms:** Confirmed by the project owner on `2026-12-14` for `CC-BY-SA-4.0` publication.
- **Excluded Tier-1 seeds:** per the Neon D2 review, these Tier-1 seed words intentionally have no D2 entry; the seed list is unchanged.
  - `fuck`, `fucking`, `shit`: profanity, unsafe for a family app.
  - `non`, `pre`: bound prefixes with no valid standalone part of speech.
  - `lol`, `wanna`: informal slang, dropped by project-owner decision.

## AI Drafting Route (Data PR D3)

- **API Route:** OpenCode Go paid API plan
- **Model:** `deepseek-v4.1-flash` (`@draft-v3` prompt; 1,916 drafted entries kept after Neon review fixes, out of 1,971 drafted)
- **Replacement drafts:** `three`, `four`, `five`, `seven`, `eight`, `nine`, `twelve`, `twenty`, `thirty`, `fifty`, `hundred`, `whatever`, `ought`, `till`, `illness`, `routine` and `summary` failed the DeepSeek draft and were hand-authored by `gemini-4-hydrogen` from reviewer-specified values in the Neon D3 review (s4); they remain `ai_draft` like the other D3 entries.
- **Date:** `2026-12-15`
- **Upstream terms:** Confirmed by the project owner on `2026-12-14` for `CC-BY-SA-4.0` publication.
- **Excluded Tier-2 seeds:** 11 skipped by `tools/seed/stoplist-editorial.txt` at draft time (`bitch`, `dick`, `sub`, `kinda`, `semi`, `porn`, `bullshit`, `bro`, `crap`, `asshole`, `lmao`), 55 drafted entries dropped per the Neon D3 review (s3.1) and added to `tools/seed/stoplist-editorial.txt` or `tools/seed/data/proper-name-denylist.txt`, plus `rep` (failed draft, dropped as informal slang and added to `tools/seed/stoplist-editorial.txt`). The committed `seed-words-v1.jsonl` is unchanged.
