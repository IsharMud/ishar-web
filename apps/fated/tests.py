"""The payout tables of ishar-mud ``src/tests/tension_essence_test.c``. Plain
unittest, no database: ``python -m unittest apps.fated.tests``."""
from types import SimpleNamespace
from unittest import TestCase

from .essence import ClimbPay, PayTerms, bank, ranked_runs


SEASON_16 = PayTerms(
    slope_knee=5, slope_above_pct=20, second_run_divisor=1, third_run_divisor=3,
)
STANDARD = PayTerms()


def pay(climbs, loose=0, remorts=0, terms=SEASON_16):
    return ClimbPay(runs=ranked_runs(climbs, loose, terms), remorts=remorts)


class BankTest(TestCase):
    def test_flat_slope(self):
        self.assertEqual(
            [bank(t, SEASON_16) for t in range(11)],
            [16, 19, 22, 25, 28, 32, 35, 38, 41, 44, 48],
        )
        self.assertEqual(bank(19, SEASON_16), 76)
        self.assertEqual(bank(-4, SEASON_16), 16)

    def test_slope_bends_at_the_knee(self):
        self.assertEqual(
            [bank(t, STANDARD) for t in range(11)],
            [16, 19, 22, 25, 28, 32, 33, 35, 36, 38, 40],
        )
        self.assertEqual(bank(14, STANDARD), 46)


class RankedPayTest(TestCase):
    def test_season_16_cuts_only_the_third_run(self):
        self.assertEqual(pay((60, 57, 0)).total, 117)
        self.assertEqual(pay((60, 57, 32)).total, 127)
        self.assertEqual(pay((60, 57, 0), loose=38).total, 129)
        self.assertEqual(pay((60, 57, 32), loose=38).total, 129)

    def test_standard_pays_full_half_and_a_third(self):
        for climbs, loose, expected in (
            ((46, 0, 0), 0, 46), ((46, 0, 0), 20, 56),
            ((46, 46, 46), 0, 84), ((46, 46, 46), 46, 84), ((46, 46, 46), 49, 87),
        ):
            with self.subTest(climbs=climbs, loose=loose):
                self.assertEqual(pay(climbs, loose, terms=STANDARD).total, expected)

    def test_loose_ranks_below_its_equals(self):
        runs = pay((60, 32, 0), loose=60).runs
        self.assertEqual([(r.value, r.kind) for r in runs],
                         [(60, "woven"), (60, "loose"), (32, "woven")])

    def test_a_fourth_run_is_listed_and_pays_nothing(self):
        last = pay((60, 57, 32), loose=2).runs[-1]
        self.assertEqual((last.kind, last.pay, last.share), ("loose", 0, "nothing"))


class RemortFloorTest(TestCase):
    def test_takes_the_higher_and_never_the_sum(self):
        for climbs, loose, remorts, expected in (
            ((0, 0, 0), 4, 14, 14), ((0, 0, 0), 21, 11, 21), ((41, 0, 0), 22, 19, 63),
            ((0, 0, 0), 4, 4, 4), ((0, 0, 0), 0, 0, 0), ((0, 0, 0), 0, 40, 16),
        ):
            with self.subTest(climbs=climbs, loose=loose, remorts=remorts):
                self.assertEqual(pay(climbs, loose, remorts).total, expected)

    def test_runs_pay_when_the_floor_only_equals_them(self):
        self.assertFalse(pay((0, 0, 0), 4, 4).floor_pays)
        self.assertTrue(pay((0, 0, 0), 4, 5).floor_pays)


class PayTermsTest(TestCase):
    @staticmethod
    def season(knee=5, above=20, second=1, third=3):
        return SimpleNamespace(
            tension_slope_knee=knee, tension_slope_above_pct=above,
            fated_second_run_divisor=second, fated_third_run_divisor=third,
        )

    def test_reads_the_season_row(self):
        self.assertEqual(PayTerms.of(self.season()), SEASON_16)

    def test_no_season_or_broken_terms_fall_back_to_standard(self):
        for season in (None, self.season(above=21), self.season(second=0),
                       self.season(second=3, third=2)):
            with self.subTest(season=season):
                self.assertEqual(PayTerms.of(season), STANDARD)
