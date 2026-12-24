from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("trials", "0002_trial_start"),
    ]

    operations = [
        migrations.AddField(
            model_name="trialcomment",
            name="changes",
            field=models.JSONField(
                blank=True,
                help_text="Edits to the application: [{label, segments}] (see diff.py).",
                null=True,
                verbose_name="Changes",
            ),
        ),
    ]
