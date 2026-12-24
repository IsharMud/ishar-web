"""
Immortal Trial state transitions — the only place application state mutates.

Each verb performs the authoritative DB change (status, timestamps, timeline
comment) and — in the SAME transaction — enqueues the Discord side-effect onto
the `trial_sync_queue` outbox for the host daemon to replay (transactional
outbox: the intent commits atomically with the state change). Internal staff
comments never enqueue: the daemon posts to a channel applicants may read.

Acceptance performs the site's only write to a game-owned `accounts` column:
a guarded single-column UPDATE raising `immortal_level` from none to its first
tier, never a downgrade and never a full-row save. That tier is what the game
reads as level 21 — Aspirant — for every character on the account, so it opens
the `imm` staff channel to the applicant's mortals at their next login. It does
not raise a character or grant a zone: those are done by hand in the game, and
`start_trial` records that they were.
"""
import logging
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import Account, ImmortalLevel
from apps.core.utils.staff import staff_name  # noqa: F401 - shared, re-exported
from apps.core.utils.text import clean_text

from . import eligibility
from .diff import word_diff
from .models import (
    OPEN_STATUSES,
    PROJECT_WINDOW,
    REVIEW_WINDOW,
    TrialApplication,
    TrialComment,
    TrialCommentKind,
    TrialStatus,
    TrialSyncAction,
    TrialSyncTask,
    TrialTrack,
)

log = logging.getLogger(__name__)

CHARACTER_MAX = 64
PROPOSAL_MAX = 4000
EXPERIENCE_MAX = 4000
COMMENT_MAX = 2000
REASON_MAX = 255
APPLICANT_HOURLY_MAX = 10


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #

def _now():
    return timezone.now()


def _add_comment(
    application, kind, author, body, is_internal=False, changes=None,
) -> TrialComment:
    return TrialComment.objects.create(
        application=application,
        kind=kind,
        is_internal=is_internal,
        author=author,
        body=body,
        changes=changes,
        created_at=_now(),
    )


def add_system_comment(application, actor, body, changes=None) -> TrialComment:
    """Record a state change on the timeline (the audit trail)."""
    return _add_comment(
        application, TrialCommentKind.SYSTEM, actor, body, changes=changes,
    )


def enqueue(application, action, actor, payload=None) -> None:
    """Append a Discord side-effect intent to the outbox, inside the action's
    transaction, so delivery intent commits atomically with the state change."""
    TrialSyncTask.objects.create(
        application=application,
        action=action,
        actor=actor,
        payload=payload or {},
        created_at=_now(),
    )


def _check_applicant_pace(account) -> None:
    """Each of these posts to the staff channel through one shared queue, so
    an unbounded applicant could bury everyone else's. Counted per account:
    withdrawing and reapplying doesn't reset it."""
    recent = TrialSyncTask.objects.filter(
        application__account=account,
        action__in=(
            TrialSyncAction.SUBMITTED, TrialSyncAction.EDITED, TrialSyncAction.REPLY,
        ),
        created_at__gt=_now() - timedelta(hours=1),
    ).count()
    if recent >= APPLICANT_HOURLY_MAX:
        raise ValidationError(
            "That's a lot of updates in one hour. Please try again later."
        )


def _validate_fields(data) -> dict:
    """Validate and sanitize the application form fields (submit + resubmit)."""
    character_name = clean_text(data.get("character_name"), CHARACTER_MAX)
    track = data.get("track")
    proposal = clean_text(data.get("proposal"), PROPOSAL_MAX)
    experience = clean_text(data.get("experience"), EXPERIENCE_MAX)
    if not character_name:
        raise ValidationError("Which character are you known by?")
    if track not in TrialTrack:
        raise ValidationError("Pick a track: Zoner or Coder.")
    if not proposal:
        raise ValidationError("A project proposal is required.")
    if not data.get("ack_ai_policy"):
        raise ValidationError(
            "You must acknowledge the original-work policy for trial writing."
        )
    if not data.get("ack_commitment"):
        raise ValidationError(
            "You must acknowledge the time and communication commitment."
        )
    return {
        "character_name": character_name,
        "track": track,
        "proposal": proposal,
        "experience": experience,
        "ack_ai_policy": True,
        "ack_commitment": True,
    }


def _changes(application, fields) -> list[dict]:
    """What `fields` would change on the application, as timeline diffs."""
    changes = []
    for name in ("character_name", "track", "proposal", "experience"):
        before, after = getattr(application, name), fields[name]
        if before == after:
            continue
        if name == "track":
            before, after = TrialTrack(before).label, TrialTrack(after).label
        changes.append({
            "label": application._meta.get_field(name).verbose_name,
            "segments": word_diff(before, after),
        })
    return changes


def _applicant_name(account) -> str:
    """Attribution for applicant-authored timeline entries."""
    application = account.trial_applications.order_by("-id").first()
    if application and application.character_name:
        return application.character_name
    return account.get_username()


# --------------------------------------------------------------------------- #
# Applicant actions
# --------------------------------------------------------------------------- #

def submit(account, data) -> TrialApplication:
    """Create a new application and start the 7-day review clock."""
    fields = _validate_fields(data)
    if TrialApplication.objects.filter(
        account=account, status__in=OPEN_STATUSES
    ).exists():
        raise ValidationError("You already have an open application.")
    _check_applicant_pace(account)
    now = _now()
    try:
        with transaction.atomic():
            application = TrialApplication.objects.create(
                account=account,
                status=TrialStatus.SUBMITTED,
                open_slot=account.account_id,
                submitted_at=now,
                due_at=now + REVIEW_WINDOW,
                **fields,
            )
            add_system_comment(
                application, fields["character_name"], "Application submitted."
            )
            payload = {
                "track": fields["track"],
                "character_name": fields["character_name"],
                **eligibility.check(account).as_payload(),
            }
            enqueue(
                application,
                TrialSyncAction.SUBMITTED,
                fields["character_name"],
                payload,
            )
    except IntegrityError:
        # The open_slot unique constraint caught a double-submit race.
        raise ValidationError("You already have an open application.")
    return application


def resubmit(application, account, data) -> TrialApplication:
    """Revise a sent-back application; restarts the 7-day review clock."""
    if application.account_id != account.account_id:
        raise ValidationError("This is not your application.")
    if application.status != TrialStatus.NEEDS_REVISION:
        raise ValidationError("This application is not awaiting revision.")
    fields = _validate_fields(data)
    changes = _changes(application, fields)
    now = _now()
    with transaction.atomic():
        for name, value in fields.items():
            setattr(application, name, value)
        application.status = TrialStatus.SUBMITTED
        application.submitted_at = now
        application.due_at = now + REVIEW_WINDOW
        application.revision_count += 1
        application.save(update_fields=(
            *fields, "status", "submitted_at", "due_at", "revision_count",
        ))
        add_system_comment(
            application, fields["character_name"], "Revised and resubmitted.",
            changes=changes,
        )
        payload = {
            "track": fields["track"],
            "character_name": fields["character_name"],
            **eligibility.check(account).as_payload(),
        }
        enqueue(
            application,
            TrialSyncAction.RESUBMITTED,
            fields["character_name"],
            payload,
        )
    return application


def edit(application, account, data) -> TrialApplication:
    """Applicant corrects an application still under review. The review clock
    keeps running, and the timeline shows staff exactly what changed."""
    if application.account_id != account.account_id:
        raise ValidationError("This is not your application.")
    fields = _validate_fields(data)
    with transaction.atomic():
        # Locked so a staff decision can't land between the check and the save.
        application = TrialApplication.objects.select_for_update().get(
            pk=application.pk
        )
        if not application.is_submitted():
            raise ValidationError("This application is no longer under review.")
        changes = _changes(application, fields)
        if not changes:
            raise ValidationError("Nothing has changed since you last saved.")
        _check_applicant_pace(account)
        for name, value in fields.items():
            setattr(application, name, value)
        application.save(update_fields=tuple(fields))
        add_system_comment(
            application, fields["character_name"], "Edited the application.",
            changes=changes,
        )
        enqueue(
            application,
            TrialSyncAction.EDITED,
            fields["character_name"],
            {"fields": [change["label"] for change in changes]},
        )
    return application


def applicant_reply(application, account, text) -> str:
    """Applicant posts to the thread while the application is open."""
    if application.account_id != account.account_id:
        raise ValidationError("This is not your application.")
    if not application.is_open():
        raise ValidationError("This application is closed.")
    text = clean_text(text, COMMENT_MAX)
    if not text:
        raise ValidationError("A reply cannot be empty.")
    author = _applicant_name(account)
    with transaction.atomic():
        # Locked so parallel replies can't all pass the pace check.
        TrialApplication.objects.select_for_update().get(pk=application.pk)
        _check_applicant_pace(account)
        _add_comment(application, TrialCommentKind.APPLICANT, author, text)
        enqueue(application, TrialSyncAction.REPLY, author, {"text": text})
    return "Reply posted."


def withdraw(application, account) -> str:
    """Applicant withdraws an open application, freeing the open slot."""
    if application.account_id != account.account_id:
        raise ValidationError("This is not your application.")
    if not application.is_open():
        raise ValidationError("This application is already closed.")
    author = _applicant_name(account)
    with transaction.atomic():
        application.status = TrialStatus.WITHDRAWN
        application.open_slot = None
        application.decided_at = _now()
        application.save(update_fields=("status", "open_slot", "decided_at"))
        add_system_comment(application, author, "Application withdrawn.")
        enqueue(application, TrialSyncAction.WITHDRAWN, author)
    return "Application withdrawn."


# --------------------------------------------------------------------------- #
# Staff actions
# --------------------------------------------------------------------------- #

def staff_comment(application, actor, text, internal=False) -> str:
    """Staff comment — applicant-facing by default, or internal-only."""
    text = clean_text(text, COMMENT_MAX)
    if not text:
        raise ValidationError("A comment cannot be empty.")
    with transaction.atomic():
        _add_comment(
            application, TrialCommentKind.STAFF, actor, text, is_internal=internal
        )
        # Internal notes never reach the outbox: the daemon posts to Discord,
        # where the applicant may be reading.
        if not internal:
            enqueue(application, TrialSyncAction.COMMENT, actor, {"text": text})
    kind = "Internal note" if internal else "Comment"
    return f"{kind} added to application #{application.pk}."


def send_back(application, actor, note) -> str:
    """Send back for revision — unlocks the form for the applicant."""
    note = clean_text(note, COMMENT_MAX)
    if not note:
        raise ValidationError(
            "A revision request needs a note telling the applicant what to fix."
        )
    if application.status == TrialStatus.NEEDS_REVISION:
        return f"Application #{application.pk} is already awaiting revision."
    if not application.is_open():
        raise ValidationError("This application has already been decided.")
    with transaction.atomic():
        application.status = TrialStatus.NEEDS_REVISION
        application.save(update_fields=("status",))
        add_system_comment(application, actor, f"Needs revision: {note}")
        enqueue(application, TrialSyncAction.NEEDS_REVISION, actor, {"note": note})
    return f"Application #{application.pk} sent back for revision."


def reject(application, actor, reason) -> str:
    """Reject with a required reason (shown to the applicant)."""
    reason = clean_text(reason, REASON_MAX)
    if not reason:
        raise ValidationError("A rejection requires a reason.")
    if not application.is_open():
        raise ValidationError("This application has already been decided.")
    with transaction.atomic():
        application.status = TrialStatus.REJECTED
        application.rejection_reason = reason
        application.decided_by = actor
        application.decided_at = _now()
        application.open_slot = None
        application.save(update_fields=(
            "status", "rejection_reason", "decided_by", "decided_at", "open_slot",
        ))
        add_system_comment(application, actor, f"Rejected: {reason}")
        enqueue(application, TrialSyncAction.REJECTED, actor, {"reason": reason})
    return f"Application #{application.pk} rejected."


def accept(application, actor) -> str:
    """Accept, and open the account's staff access if it has none."""
    if not application.is_open():
        raise ValidationError("This application has already been decided.")
    with transaction.atomic():
        application.status = TrialStatus.ACCEPTED
        application.decided_by = actor
        application.decided_at = _now()
        application.open_slot = None
        application.save(update_fields=(
            "status", "decided_by", "decided_at", "open_slot",
        ))
        # The accounts table is managed = False. Guarded single-column
        # queryset UPDATE only — never account.save(), which would rewrite
        # every game-owned field — and never a downgrade: 0/None -> first tier
        # only. An account already holding a tier is accepted without touching
        # the column.
        granted = bool(Account.objects.filter(
            Q(immortal_level__isnull=True) | Q(immortal_level=ImmortalLevel.NONE),
            pk=application.account_id,
        ).update(immortal_level=ImmortalLevel.IMMORTAL))
        add_system_comment(application, actor, "Accepted — welcome to the trial.")
        if granted:
            add_system_comment(
                application, actor,
                "Staff access opened on the account: the imm channel is "
                "available from the next login. Aspirant rank and a zone "
                "follow in the game.",
            )
        enqueue(application, TrialSyncAction.ACCEPTED, actor, {"granted": granted})
    return (
        f"Application #{application.pk} accepted. "
        "Next: set the trial up in the game."
    )


def start_trial(application, actor) -> str:
    """Record that the in-game setup is done and start the project clock."""
    if not application.is_accepted():
        raise ValidationError("Only an accepted application can start a trial.")
    if application.trial_started_at:
        return f"The trial for #{application.pk} has already started."
    now = _now()
    with transaction.atomic():
        application.trial_started_at = now
        application.trial_started_by = actor
        application.project_due_at = now + PROJECT_WINDOW
        application.save(update_fields=(
            "trial_started_at", "trial_started_by", "project_due_at",
        ))
        add_system_comment(
            application, actor,
            "Trial set up in the game — the four-week project clock starts now.",
        )
        enqueue(application, TrialSyncAction.STARTED, actor)
    return f"Trial started for #{application.pk}."
