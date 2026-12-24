"""Plain unittest, no database: ``python -m unittest apps.trials.tests``."""
from unittest import TestCase

from .diff import DELETE, EQUAL, INSERT, fold, word_diff


class WordDiffTest(TestCase):
    def test_typo(self):
        self.assertEqual(
            word_diff("A drownd mill", "A drowned mill"),
            [[EQUAL, "A "], [DELETE, "drownd"], [INSERT, "drowned"], [EQUAL, " mill"]],
        )

    def test_adjacent_words_are_one_change(self):
        self.assertEqual(
            word_diff("the old mill", "the new keep"),
            [[EQUAL, "the "], [DELETE, "old mill"], [INSERT, "new keep"]],
        )

    def test_from_and_to_empty(self):
        self.assertEqual(word_diff("", "New text"), [[INSERT, "New text"]])
        self.assertEqual(word_diff("Old", ""), [[DELETE, "Old"]])

    def test_both_versions_are_recoverable(self):
        before = "one two  three\n\nfour five six " * 60
        after = before.replace("four", "4").replace("\n\n", "\n") + "seven"
        segments = word_diff(before, after)
        self.assertEqual("".join(t for op, t in segments if op != INSERT), before)
        self.assertEqual("".join(t for op, t in segments if op != DELETE), after)


class FoldTest(TestCase):
    def test_folds_long_unchanged_runs_only(self):
        long = "x" * 500
        self.assertEqual(
            fold([[EQUAL, long], [DELETE, long], [EQUAL, long], [INSERT, "b"], [EQUAL, long]]),
            [
                [EQUAL, "…" + "x" * 60],
                [DELETE, long],
                [EQUAL, "x" * 60 + "…" + "x" * 60],
                [INSERT, "b"],
                [EQUAL, "x" * 60 + "…"],
            ],
        )
