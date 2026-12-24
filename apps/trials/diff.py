"""Word-level diffs for the application timeline. No Django here, so the
tests run without a database."""
import re
from difflib import SequenceMatcher

EQUAL, DELETE, INSERT = "=", "-", "+"

# Unchanged runs longer than this are folded to their edges for display.
FOLD_OVER = 160
FOLD_KEEP = 60


def word_diff(before, after) -> list[list[str]]:
    """[op, text] segments. Dropping the inserts yields `before`; dropping the
    deletes yields `after`."""
    old, new = (re.findall(r"\s+|\S+", text) for text in (before, after))
    segments, removed, added = [], "", ""

    def flush():
        segments.extend(
            [op, text] for op, text in ((DELETE, removed), (INSERT, added)) if text
        )

    for op, a1, a2, b1, b2 in SequenceMatcher(None, old, new).get_opcodes():
        was, now = "".join(old[a1:a2]), "".join(new[b1:b2])
        # A lone space between two changed words reads as one change, not two.
        if op == "equal" and not (was.isspace() and (removed or added)):
            flush()
            removed = added = ""
            segments.append([EQUAL, was])
        else:
            removed += was
            added += now
    flush()
    return segments


def fold(segments) -> list[list[str]]:
    """Shorten long unchanged runs, keeping the words next to each change."""
    folded = []
    last = len(segments) - 1
    for i, (op, text) in enumerate(segments):
        if op == EQUAL and len(text) > FOLD_OVER:
            head = text[:FOLD_KEEP] if i else ""
            tail = text[-FOLD_KEEP:] if i < last else ""
            text = f"{head}…{tail}"
        folded.append([op, text])
    return folded
