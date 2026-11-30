"""
Where a trial stands in the game, read from the applicant's characters.

The site has no record of a builder's rank and must not invent one: the
account tier written on acceptance is the same value for an Aspirant and a
proven Immortal, and the promotion between them is a `frob` on the character.
So rank is always derived here from `players.true_level`, never stored on the
application.
"""
from dataclasses import dataclass

from django.conf import settings

from apps.players.models.base import PlayerBase
from apps.players.utils import get_immortal_type


@dataclass(frozen=True)
class TrialStanding:
    """The applicant account's characters, as the review pages need them."""

    characters: tuple  # (name, true_level), highest level first
    named: str | None  # the account's character matching the application
    staff_level: int | None  # highest staff level on the account, if any

    @property
    def is_raised(self) -> bool:
        return self.staff_level is not None

    @property
    def is_promoted(self) -> bool:
        """Past Aspirant: the veil has lifted."""
        return self.is_raised and self.staff_level > settings.MIN_IMMORTAL_LEVEL

    @property
    def rank(self) -> str | None:
        return get_immortal_type(level=self.staff_level)

    @property
    def other_names(self) -> list:
        return [name for name, _ in self.characters if name != self.named]


def staff_levels(account_ids) -> dict:
    """Highest staff level per account, for accounts that have one."""
    levels = {}
    rows = PlayerBase.objects.filter(
        account_id__in=account_ids,
        is_deleted=0,
        true_level__gte=settings.MIN_IMMORTAL_LEVEL,
    ).values_list("account_id", "true_level")
    for account_id, level in rows:
        levels[account_id] = max(level, levels.get(account_id, 0))
    return levels


def standing(application) -> TrialStanding:
    characters = tuple(
        PlayerBase.objects.filter(account_id=application.account_id, is_deleted=0)
        .order_by("-true_level", "name")
        .values_list("name", "true_level")
    )
    # `character_name` is free text from the applicant. It only becomes a
    # command target if it is one of *their* characters — otherwise a typo or
    # a borrowed name would have staff frob somebody else.
    wanted = application.character_name.strip().lower()
    named = next((name for name, _ in characters if name.lower() == wanted), None)
    top = characters[0][1] if characters else 0
    return TrialStanding(
        characters=characters,
        named=named,
        staff_level=top if top >= settings.MIN_IMMORTAL_LEVEL else None,
    )
