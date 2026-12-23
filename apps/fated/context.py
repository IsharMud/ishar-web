"""Template context for the Tension panels. The profile is public and carries
only competitive standing; the loom and essence stay on the owner's portal."""
from apps.seasons.utils import get_current_season

from .essence import PayTerms
from .tension import (
    HELP_TOPICS, account_loom, account_standing, board_rank, burden_table,
    player_life,
)


def current_season():
    """The active season, or None when it cannot be read."""
    try:
        return get_current_season()
    except Exception:
        return None


def fated_season_active() -> bool:
    season = current_season()
    return bool(season and season.is_fated)


def account_tension_context(account) -> dict:
    """The account-level Tension block: standing + the loom. Empty outside a
    Fated season, where every season field reads as zero."""
    season = current_season()
    if not (season and season.is_fated):
        return {}
    return {
        "standing": account_standing(account, PayTerms.of(season)),
        "loom": account_loom(account),
        "help_topics": HELP_TOPICS,
        "burden_table": burden_table(),
    }


def player_tension_context(player) -> dict:
    """The public block: this life, and the account's best climbs with their
    board ranks. Empty for a non-Fated character or outside a Fated season."""
    if not player.is_fated() or not fated_season_active():
        return {}
    account = player.account
    return {
        "life": player_life(player),
        "between_lives": bool(player.is_deleted),
        "standing": {
            "best": account.season_max_tension or 0,
            "best_rank": board_rank(account),
            "lifetime_best": account.max_tension or 0,
            "lifetime_rank": board_rank(account, lifetime=True),
        },
    }
