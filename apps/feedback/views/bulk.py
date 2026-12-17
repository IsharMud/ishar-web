"""
Bulk staff actions over a selection of reports from the triage list.

Each report goes through the same service call as its single-report button,
in its own transaction, so one bad row can't roll back the rest. A report the
verb doesn't fit is skipped with a reason instead of being forced: bulk resolve
never turns a won't-fix or duplicate into "fixed", and bulk Claude assignment
never re-posts `@claude` on a report Claude already has.
"""
import logging

from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import Http404, JsonResponse
from django.views.generic.base import View

from apps.core.views.mixins import EternalRequiredMixin, NeverCacheMixin

from .. import services
from ..models import Feedback, FeedbackResolution, claude_assigned
from .actions import god_gate, report_state

log = logging.getLogger(__name__)

# Far above a page (25); only a guard against a hand-built request.
BULK_MAX = 100


class Skip(Exception):
    """The verb doesn't apply to this report; the message says why."""


def _ack(feedback, actor, note):
    if feedback.acknowledged_by:
        raise Skip(f"already acknowledged by {feedback.acknowledged_by}")
    return services.acknowledge(feedback, actor)


def _assign_claude(feedback, actor, note):
    if feedback.is_closed():
        raise Skip(f"closed ({feedback.status_label})")
    if feedback.claude_assigned:
        raise Skip("already assigned to Claude")
    with transaction.atomic():
        if not feedback.acknowledged_by:
            services.acknowledge(feedback, actor)
        return services.assign_claude(feedback, actor, note)


def _resolve(feedback, actor, note):
    if feedback.is_closed():
        raise Skip(f"already closed ({feedback.status_label})")
    return services.close(feedback, actor, FeedbackResolution.FIXED, note)


BULK_ACTIONS = {
    "ack": _ack,
    "assign_claude": _assign_claude,
    "resolve": _resolve,
}


def _parse_ids(values):
    ids = []
    for value in values:
        try:
            pk = int(value)
        except (TypeError, ValueError):
            continue
        if pk > 0 and pk not in ids:
            ids.append(pk)
    return ids


class FeedbackBulkActionView(EternalRequiredMixin, NeverCacheMixin, View):
    """Apply one verb to every selected report; report per-row outcomes."""

    http_method_names = ("post",)

    def post(self, request, *args, **kwargs):
        action = kwargs.get("action")
        run = BULK_ACTIONS.get(action)
        if run is None:
            raise Http404(f"Unknown bulk feedback action: {action}")
        if denied := god_gate(request, action):
            return denied

        ids = _parse_ids(request.POST.getlist("ids"))
        if not ids:
            return JsonResponse({"ok": False, "message": "Select at least one report."}, status=400)
        if len(ids) > BULK_MAX:
            return JsonResponse(
                {"ok": False, "message": f"Select at most {BULK_MAX} reports at a time."},
                status=400,
            )

        actor = services.staff_name(request.user)
        note = request.POST.get("note", "")
        reports = {
            fb.pk: fb
            for fb in Feedback.objects.filter(pk__in=ids).annotate(
                claude_assigned=claude_assigned()
            )
        }

        results = []
        for pk in ids:
            feedback = reports.get(pk)
            if feedback is None:
                results.append({"id": pk, "outcome": "skipped", "message": "no longer exists"})
                continue
            try:
                message = run(feedback, actor, note)
            except Skip as skip:
                results.append({"id": pk, "outcome": "skipped", "message": str(skip)})
                continue
            except ValidationError as exc:
                results.append({"id": pk, "outcome": "failed", "message": "; ".join(exc.messages)})
                continue
            except Exception:  # pragma: no cover - keep going, log detail
                log.exception("feedback: bulk %s on #%s failed", action, pk)
                results.append({"id": pk, "outcome": "failed", "message": "could not be completed"})
                continue
            feedback.refresh_from_db()
            results.append({
                "id": pk,
                "outcome": "done",
                "message": message,
                "claude_assigned": action == "assign_claude" or feedback.claude_assigned,
                **report_state(feedback),
            })

        tally = {o: sum(r["outcome"] == o for r in results) for o in ("done", "skipped", "failed")}
        return JsonResponse({
            "ok": tally["failed"] == 0,
            "message": _summary(action, tally),
            "results": results,
        })


_VERB = {"ack": "Acknowledged", "assign_claude": "Assigned to Claude", "resolve": "Resolved"}


def _summary(action, tally) -> str:
    parts = [f"{_VERB[action]} {tally['done']}"]
    if tally["skipped"]:
        parts.append(f"skipped {tally['skipped']}")
    if tally["failed"]:
        parts.append(f"failed {tally['failed']}")
    return " · ".join(parts) + "."
