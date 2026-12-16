type: internal

Clean up seed-word residue in `tools/seed`: treat alt-of, synonym-of, letter-case-form, abbreviation/initialism, radiotelephony/NATO-alphabet and heraldic senses as non-core; require lowercase frequency use for tokens shadowed by a capitalised Kaikki name entry; extend the reviewed proper-name denylist (`japan`, `english`, `washington`, `canada`, `india`, `peter`, `steve`, `joe`, `jim`, `victoria`, `lee` and other residue); pin the kaikki dump sha256 in `sources.json`; regenerate seed words, hints, coverage and provenance counts.
