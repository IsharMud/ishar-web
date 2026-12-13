from django.db import models
from django.utils.translation import gettext_lazy as _

from apps.skills.models.skill import Skill


class RemortUpgradeManager(models.Manager):
    def get_by_natural_key(self, name):
        # Natural key is remort upgrade name.
        return self.get(name=name)


class RemortUpgrade(models.Model):
    """Ishar remort upgrade."""

    objects = RemortUpgradeManager()

    upgrade_id = models.AutoField(
        help_text=_(
            "Auto-generated, permanent identification number of the remort "
            "upgrade."
        ),
        primary_key=True,
        verbose_name=_("Upgrade ID"),
    )
    name = models.CharField(
        help_text=_("Name of the remort upgrade."),
        max_length=20,
        unique=True,
        verbose_name=_("Name"),
    )
    renown_cost = models.PositiveSmallIntegerField(
        help_text=_("Renown cost of the remort upgrade."),
        verbose_name=_("Renown Cost")
    )
    max_value = models.PositiveSmallIntegerField(
        help_text=_("Maximum value of the remort upgrade."),
        verbose_name=_("Maximum Value"),
    )
    scale = models.IntegerField(
        help_text=_("Scale of the remort upgrade."),
        verbose_name=_("Scale"),
    )
    display_name = models.CharField(
        help_text=_("Display name of the remort upgrade."),
        max_length=30,
        verbose_name=_("Display Name"),
    )
    can_buy = models.BooleanField(
        help_text=_("Whether the remort upgrade can be bought."),
        verbose_name=_("Can Buy?"),
    )
    bonus = models.IntegerField(
        help_text=_("Bonus of the remort upgrade."),
        verbose_name=_("Bonus")
    )
    # The game prices HARDCORE (Fated) characters from the "survival_*"
    #   columns; the names predate the game types' current meaning.
    survival_scale = models.IntegerField(
        help_text=_("Scale of the remort upgrade, for hardcore players."),
        verbose_name=_("Hardcore Scale"),
    )
    survival_renown_cost = models.IntegerField(
        help_text=_("Renown cost of the remort upgrade, for hardcore players."),
        verbose_name=_("Hardcore Renown Cost"),
    )
    reward_skill = models.ForeignKey(
        to=Skill,
        to_field="id",
        blank=True,
        null=True,
        db_column="reward_skill",
        on_delete=models.DO_NOTHING,
        help_text=_("Skill rewarded by the remort upgrade."),
        verbose_name=_("Reward Skill"),
    )

    class Meta:
        db_table = "remort_upgrades"
        default_related_name = "upgrade"
        managed = False
        ordering = ("-can_buy", "display_name")
        verbose_name = _("Remort Upgrade")
        verbose_name_plural = _("Remort Upgrades")

    def __repr__(self) -> str:
        return f"{self.__class__.__name__}: {self.__str__()} ({self.pk})"

    def __str__(self) -> str:
        return self.display_name

    @property
    def anchor(self) -> str:
        return self.name.strip().lower().replace("_", "-")

    def calculate_tiers(self, hardcore: bool) -> list:
        # Renown cost of each tier, 1..max_value: price × ceil(tier / scale),
        #   as the game charges it (person.c get_character_upgrade_investment).
        if self.can_buy is not True:
            return []
        price, scale = self.renown_cost, self.scale
        if hardcore:
            price, scale = self.survival_renown_cost, self.survival_scale
        scale = max(1, scale)
        return [price * -(-tier // scale) for tier in range(1, self.max_value + 1)]

    @property
    def hardcore_tiers(self) -> list:
        return self.calculate_tiers(hardcore=True)

    @property
    def tiers(self) -> list:
        return self.calculate_tiers(hardcore=False)

    def natural_key(self) -> str:
        # Natural key is remort upgrade name.
        return self.name
