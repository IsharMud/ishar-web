from django.db.models import IntegerChoices


class ImmortalLevel(IntegerChoices):
    """
    Account staff tier — the game-owned `accounts.immortal_level` column.

    The names are the game's own and are one rung out of step with character
    rank: the game reads an account's effective staff level as
    `20 + immortal_level`, so IMMORTAL (1) is level 21, which is **Aspirant**
    (the trial rank), not Immortal (22). The values are shared with the game
    and its web bridge, so they are never renumbered here. A character's actual
    rank is its `true_level` (`settings.IMMORTAL_LEVELS`); site gates compare
    this tier by name only.
    """

    NONE = 0
    IMMORTAL = 1
    ARTISAN = 2
    ETERNAL = 3
    FORGER = 4
    GOD = 5

    def __repr__(self) -> str:
        return f"{self.__class__.__name__}: {self.__str__()} ({self.value})"

    def __str__(self) -> str:
        return self.name.title()
