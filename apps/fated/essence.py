"""Fated essence, mirrored from the game (ishar-mud ``dbase/tension_essence.c``,
``docs/fated_tension_spec.md`` "Essence"). Integer math, division last. Free of
Django so ``python -m unittest apps.fated.tests`` pins the payout tables
without a database.
"""
from dataclasses import dataclass


SUMMIT_REMORTS = 10            # the prayer after the summit ascends
MULT_SLOPE_PCT = 20            # what a Tension point adds, up to the season's knee
PAID_RUNS = 3


def share_phrase(divisor: int) -> str:
    """A run's share as it reads after "pays"."""
    phrases = {0: "nothing", 1: "in full", 2: "half", 3: "a third", 4: "a quarter"}
    return phrases.get(divisor, f"one part in {divisor}")


@dataclass(frozen=True)
class PayTerms:
    """A season's terms for Tension pay. The defaults are the ``seasons``
    column defaults."""

    slope_knee: int = 5
    slope_above_pct: int = 10
    second_run_divisor: int = 2
    third_run_divisor: int = 3

    @classmethod
    def of(cls, season) -> "PayTerms":
        """The season's own terms. The game refuses terms under which a
        better climb could pay less and runs on the standard ones; so do we."""
        if season is None:
            return cls()
        terms = cls(
            slope_knee=season.tension_slope_knee,
            slope_above_pct=season.tension_slope_above_pct,
            second_run_divisor=season.fated_second_run_divisor,
            third_run_divisor=season.fated_third_run_divisor,
        )
        return terms if terms.valid else cls()

    @property
    def valid(self) -> bool:
        return (
            self.slope_knee >= 0
            and 0 <= self.slope_above_pct <= MULT_SLOPE_PCT
            and 1 <= self.second_run_divisor <= self.third_run_divisor
        )

    @property
    def bends(self) -> bool:
        return self.slope_above_pct != MULT_SLOPE_PCT

    @property
    def second_share(self) -> str:
        return share_phrase(self.second_run_divisor)

    @property
    def third_share(self) -> str:
        return share_phrase(self.third_run_divisor)

    def divisor(self, rank: int) -> int:
        """The divisor for the run at ``rank`` (0: the best); 0 pays nothing."""
        divisors = (1, self.second_run_divisor, self.third_run_divisor)
        return divisors[rank] if rank < PAID_RUNS else 0


def essence_formula(remorts: int) -> int:
    """f(r) = r + (r/5)*3 — the per-character essence formula."""
    remorts = max(0, int(remorts))
    return remorts + (remorts // 5) * 3


def multiply(value: int, tension: int, terms: PayTerms) -> int:
    """value × m(T), integer division last."""
    tension = max(0, int(tension))
    below = min(tension, terms.slope_knee)
    pct = 100 + MULT_SLOPE_PCT * below + terms.slope_above_pct * (tension - below)
    return value * pct // 100


def bank(tension: int, terms: PayTerms) -> int:
    """Woven essence an ascension banks at net Tension T: f(10) × m(T)."""
    return multiply(essence_formula(SUMMIT_REMORTS), tension, terms)


def remort_floor(season_remorts: int) -> int:
    """What the season's remorts are worth on their own: one each, at most
    one finished climb at Tension 0."""
    return min(max(0, season_remorts), essence_formula(SUMMIT_REMORTS))


@dataclass(frozen=True)
class Run:
    """A finished climb, or the loose high-water, at its rank."""

    value: int
    kind: str                        # "woven" or "loose"
    divisor: int

    @property
    def pay(self) -> int:
        return self.value // self.divisor if self.divisor else 0

    @property
    def share(self) -> str:
        return share_phrase(self.divisor)


def ranked_runs(climbs, loose: int, terms: PayTerms) -> list[Run]:
    """The season's runs, best first; loose ranks below its equals."""
    runs = [(value, "woven") for value in climbs] + [(loose, "loose")]
    runs = sorted((r for r in runs if r[0] > 0), key=lambda r: r[0], reverse=True)
    return [
        Run(value=value, kind=kind, divisor=terms.divisor(rank))
        for rank, (value, kind) in enumerate(runs)
    ]


@dataclass(frozen=True)
class ClimbPay:
    """What a season's climbs pay: the ranked runs, or the remort floor when
    that is higher. Never their sum."""

    runs: list[Run]
    remorts: int

    @property
    def ranked(self) -> int:
        return sum(run.pay for run in self.runs)

    @property
    def floor(self) -> int:
        return remort_floor(self.remorts)

    @property
    def floor_pays(self) -> bool:
        return self.floor > self.ranked

    @property
    def total(self) -> int:
        return max(self.ranked, self.floor)
