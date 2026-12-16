type: internal

Clean up seed-word residue in `tools/seed`: relax the Kaikki `alt-of` filter so common alternative-spelling words (`favorite`, `okay`, `labor`, `anymore`, `healthcare`, `neighbor`, `forth`) stay eligible; extend the reviewed proper-name denylist (`japan`, `english`, `dutch`, `greek`, `spanish`, `warren`, `anna`, `carl`, `laura`, `steven` and other residue); pin the kaikki dump sha256 in `sources.json`; regenerate seed words, hints, coverage and provenance counts.
