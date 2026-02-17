#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["libvoikko"]
# ///
"""Finnish word deduplication checker using Voikko morphological analysis.

Takes new words and checks them against a reference list using 3-tier matching:
  1. Exact match (case-insensitive)
  2. Lemma match (Voikko base form comparison)
  3. Levenshtein distance ≤ 2 (near-match warning)

Usage:
    uv run scripts/dedup.py <new_words.json> <reference.json>

Input:  JSON arrays with objects containing at least a "fi" field
Output: JSON to stdout:
    {"clean": [...], "duplicates": [...], "near_matches": [...]}
"""

import json
import sys

import libvoikko

VOIKKO_DICT = "/opt/homebrew/lib/voikko"


def init_voikko():
    return libvoikko.Voikko("fi", VOIKKO_DICT)


def get_baseforms(voikko, word):
    """Get all possible base forms of a Finnish word."""
    analyses = voikko.analyze(word)
    baseforms = set()
    for a in analyses:
        if "BASEFORM" in a:
            baseforms.add(a["BASEFORM"].lower())
    baseforms.add(word.lower().strip())
    return baseforms


def levenshtein(s1, s2):
    """Compute Levenshtein edit distance."""
    if len(s1) < len(s2):
        return levenshtein(s2, s1)
    if len(s2) == 0:
        return len(s1)
    prev = range(len(s2) + 1)
    for i, c1 in enumerate(s1):
        curr = [i + 1]
        for j, c2 in enumerate(s2):
            curr.append(min(prev[j + 1] + 1, curr[j] + 1, prev[j] + (c1 != c2)))
        prev = curr
    return prev[len(s2)]


def build_lemma_index(voikko, words):
    """Build baseform → [fi_words] mapping."""
    index = {}
    for entry in words:
        fi = entry if isinstance(entry, str) else entry.get("fi", "")
        if not fi:
            continue
        for bf in get_baseforms(voikko, fi):
            index.setdefault(bf, []).append(fi)
    return index


def check_duplicates(voikko, reference, new_words):
    """Check new words against reference using 3-tier matching.

    Returns: (clean, duplicates, near_matches)
    """
    ref_index = build_lemma_index(voikko, reference)
    ref_fi = set()
    for entry in reference:
        fi = entry if isinstance(entry, str) else entry.get("fi", "")
        if fi:
            ref_fi.add(fi.lower().strip())

    clean = []
    duplicates = []
    near_matches = []

    for entry in new_words:
        fi = entry.get("fi", "")
        fi_lower = fi.lower().strip()

        # 1. Exact match
        if fi_lower in ref_fi:
            duplicates.append({"word": entry, "reason": f"exact: {fi}"})
            continue

        # 2. Lemma match
        new_baseforms = get_baseforms(voikko, fi)
        lemma_match = None
        for bf in new_baseforms:
            if bf in ref_index:
                lemma_match = ref_index[bf]
                break

        if lemma_match:
            duplicates.append(
                {"word": entry, "reason": f"lemma: {fi} ↔ {lemma_match}"}
            )
            continue

        # 3. Levenshtein distance
        close = []
        for existing_word in ref_fi:
            dist = levenshtein(fi_lower, existing_word)
            max_len = max(len(fi_lower), len(existing_word))
            if max_len > 3 and dist <= 2:
                close.append({"fi": existing_word, "distance": dist})

        if close:
            near_matches.append({"word": entry, "similar": close})

        clean.append(entry)

    return clean, duplicates, near_matches


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        sys.exit(1)

    new_file = sys.argv[1]
    ref_file = sys.argv[2]

    new_words = json.loads(open(new_file).read())
    reference = json.loads(open(ref_file).read())

    voikko = init_voikko()
    clean, duplicates, near_matches = check_duplicates(voikko, reference, new_words)
    voikko.terminate()

    result = {
        "clean": clean,
        "duplicates": duplicates,
        "near_matches": near_matches,
    }
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
