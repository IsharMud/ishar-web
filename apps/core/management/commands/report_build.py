"""Stamp the commit this container was built from into `service_builds`.

The game drafts a patch note when the commits that are running change
(ishar-mud `docs/patch_notes_drafting.md`). It has no checkout of this
repository, and `main` is not what is deployed, so the site says what it is
running: one row, written at container start from `ISHAR_BUILD_COMMIT`, which
ishar-mud's `scripts/deploy.sh` sets from this checkout's HEAD.
"""
import os
import re

from django.core.management.base import BaseCommand
from django.db import connection

SERVICE = "ishar-web"
COMMIT_ID = re.compile(r"[0-9a-f]{40}")


class Command(BaseCommand):
    help = "Record the running build's commit in service_builds."

    def handle(self, *args, **options):
        commit = os.environ.get("ISHAR_BUILD_COMMIT", "")
        if not COMMIT_ID.fullmatch(commit):
            self.stdout.write("ISHAR_BUILD_COMMIT is not set to a commit id; nothing recorded.")
            return
        with connection.cursor() as cursor:
            cursor.execute(
                "INSERT INTO service_builds (service, commit_sha) VALUES (%s, %s) "
                "ON DUPLICATE KEY UPDATE commit_sha = VALUES(commit_sha), started_at = NOW()",
                [SERVICE, commit],
            )
        self.stdout.write(f"Recorded {SERVICE} build {commit[:12]}.")
