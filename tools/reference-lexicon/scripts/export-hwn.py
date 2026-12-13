#!/usr/bin/env python3
"""Export English-Hindi lemma pairs from cfiltnlp/IWN-En + pyiwn (no glosses/examples)."""

import argparse
from pathlib import Path


def main() -> None:
    p = argparse.ArgumentParser(description="Export HWN en->hi lemma pairs to TSV.")
    p.add_argument("--iwn-en", required=True, help="Path to cfiltnlp/IWN-En data dir")
    p.add_argument("--out", required=True, help="Output TSV path")
    args = p.parse_args()

    from nltk.corpus import wordnet as wn
    import pyiwn

    pwn_map: dict[str, list[tuple[str, str]]] = {}
    for path in sorted(Path(args.iwn_en).rglob("*")):
        if path.is_file():
            pos = path.stem.split("_")[-1].lower() if "_" in path.stem else ""
            for line in path.read_text(encoding="utf-8").splitlines():
                parts = line.strip().split()
                if len(parts) >= 2 and not parts[0].startswith("#"):
                    pwn_map.setdefault(parts[1], []).append((parts[0], pos))

    syn_by_id = {str(s.synset_id()): s for s in pyiwn.IndoWordNet().all_synsets()}
    rows = ["english\thindi\tpos\tsynset_id"]
    for syn in wn.all_synsets():
        for hwn_id, pos in pwn_map.get(f"{syn.offset():08d}-{syn.pos()}", []):
            hwn_syn = syn_by_id.get(hwn_id)
            if hwn_syn:
                rows.extend(
                    f"{en.replace('_', ' ')}\t{hi.name().replace('_', ' ')}\t{pos or syn.pos()}\t{hwn_id}"
                    for en in syn.lemma_names()
                    for hi in hwn_syn.lemmas()
                )
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(rows) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
