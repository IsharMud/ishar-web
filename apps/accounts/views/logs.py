"""Staff log viewer (ishar-web#104).

A phone-friendly, Eternal-gated page that reads the game/web logs through the
host agent's read-only `log-status` / `log-tail` actions (the same agent and
socket the deploy console uses). The web container can't see the per-color log
volumes, run docker, or read the proxy's live-color state itself — the agent is
the boundary and the bridge.

Shape mirrors the deploy console: a TemplateView for the page, and small
POST-only, `JsonResponse`-returning, CSRF-protected, gated action views. These
are read-only (no re-auth), like the deploy console's ping/status probes.
"""
from django.conf import settings
from django.http import JsonResponse
from django.views.generic.base import TemplateView, View

from apps.core.views.mixins import EternalRequiredMixin, NeverCacheMixin

from ..utils.deploy_agent import DeployAgentError, fetch_log, log_status
from ..utils.log_parse import LEVELS, parse_log

# Line-count presets offered in the UI — the only counts the view accepts. The
# agent clamps to its own max (ISHAR_DEPLOY_LOG_MAX_LINES) on top.
LINE_CHOICES = (200, 500, 1000, 2000, 5000)
DEFAULT_LINES = 500
COLORS = ("live", "blue", "green")
# Agent-side runlog searches (the agent's LOG_FILTERS), offered as a runlog scope.
LOG_FILTERS = ("deaths",)

# The host agent is a long-lived process that a deploy does NOT restart (it can't
# deploy itself — see scripts/deploy-agent.py and the systemd unit). So a checkout
# that has the log actions but a still-running old agent process answers `bad-action`
# to log-status/log-tail. Turn that opaque rejection into an actionable message
# instead of a bare "agent error", so the failure is self-diagnosing.
_OUTDATED_AGENT_HINT = (
    "The host log agent doesn't recognize the log actions — it's running an "
    "outdated deploy-agent.py. On the host, update the checkout and restart it: "
    "sudo systemctl restart ishar-deploy-agent"
)


_OUTDATED_FILTER_HINT = (
    "The host log agent ignored the search — it's running a deploy-agent.py "
    "from before runlog searches. On the host, update the checkout and restart "
    "it: sudo systemctl restart ishar-deploy-agent"
)


def _agent_version_hint(payload):
    """Return an actionable message when the agent rejected the action as unknown
    (an outdated agent), else None."""
    if isinstance(payload, dict) and payload.get("error") == "bad-action":
        return _OUTDATED_AGENT_HINT
    return None


def _log_env(request):
    """(deploy_env, target) for the requested console env. Logs are Eternal for
    every env, so there's no gate — just map the selection to a box: the
    deploy.sh env (for container names) and the forward target (#1868). An
    absent/unknown env falls back to LOG_VIEWER_ENV / the local agent."""
    key = request.POST.get("env") or settings.LOG_VIEWER_ENV
    spec = settings.DEPLOY_ENVIRONMENTS.get(key) or settings.DEPLOY_ENVIRONMENTS.get(
        settings.LOG_VIEWER_ENV
    )
    if spec is None:
        return settings.LOG_VIEWER_ENV, None
    return spec["env"], spec["target"]


class LogViewerView(EternalRequiredMixin, NeverCacheMixin, TemplateView):
    """Render the log viewer. Eternal-gated (staff); unauthorized -> 404."""

    template_name = "logs.html"

    def get_context_data(self, **kwargs):
        context = super().get_context_data(**kwargs)
        context["log_sources"] = settings.LOG_VIEWER_SOURCES
        context["log_line_choices"] = LINE_CHOICES
        context["log_default_lines"] = DEFAULT_LINES
        context["log_levels"] = LEVELS
        context["log_configured"] = bool(settings.DEPLOY_AGENT_SECRET)
        # Env selector: every deploy env is viewable at Eternal; default to
        # LOG_VIEWER_ENV. A single env renders as one (still-labelled) chip.
        context["log_envs"] = [
            {"key": key, "icon": spec["icon"], "checked": key == settings.LOG_VIEWER_ENV}
            for key, spec in settings.DEPLOY_ENVIRONMENTS.items()
        ]
        return context


class LogStatusView(EternalRequiredMixin, NeverCacheMixin, View):
    """POST-only: report the live color and which containers are up. Powers the
    LIVE badge and enables/disables the color toggle. Read-only; CSRF + gate."""

    http_method_names = ("post",)

    def post(self, request, *args, **kwargs):
        env, target = _log_env(request)
        try:
            result = log_status(env, target=target)
        except DeployAgentError as exc:
            return JsonResponse(
                {"ok": False, "message": f"Log agent unavailable: {exc}"},
                status=503,
            )
        status = int(result.get("http_status", 200 if result.get("ok") else 400))
        hint = _agent_version_hint(result)
        if hint:
            result = {**result, "message": hint}
        return JsonResponse(result, status=status)


class LogFetchView(EternalRequiredMixin, NeverCacheMixin, View):
    """POST-only: fetch and parse a log tail. Allowlists source/color/lines, then
    lets the agent re-validate authoritatively. Read-only; CSRF + gate."""

    http_method_names = ("post",)

    def post(self, request, *args, **kwargs):
        source = request.POST.get("source", "")
        color = request.POST.get("color", "live")
        if source not in settings.LOG_VIEWER_SOURCES:
            return JsonResponse({"message": "Unknown log source."}, status=400)
        if color not in COLORS:
            return JsonResponse({"message": "Unknown color."}, status=400)
        log_filter = request.POST.get("filter") or None
        if log_filter is not None and (log_filter not in LOG_FILTERS or source != "runlog"):
            return JsonResponse({"message": "Unknown search."}, status=400)

        try:
            lines = int(request.POST.get("lines", DEFAULT_LINES))
        except (TypeError, ValueError):
            lines = None
        if lines not in LINE_CHOICES:
            return JsonResponse({"message": "Unknown line count."}, status=400)

        env, target = _log_env(request)
        try:
            data = fetch_log(
                actor=request.user.get_username(),
                env=env,
                source=source,
                color=color,
                lines=lines,
                log_filter=log_filter,
                target=target,
            )
        except DeployAgentError as exc:
            return JsonResponse(
                {"message": f"Log agent unavailable: {exc}"}, status=503
            )

        if not data.get("ok"):
            status = int(data.get("http_status", 502))
            hint = _agent_version_hint(data)
            return JsonResponse(
                {**data, "message": hint or data.get("detail") or "Log unavailable."},
                status=status,
            )

        # An agent that predates searches drops the key and returns a plain tail;
        # it would read as a search result, so refuse it instead.
        if log_filter and data.get("filter") != log_filter:
            return JsonResponse({"message": _OUTDATED_FILTER_HINT}, status=502)

        parsed = parse_log(data.get("text", ""), source)
        return JsonResponse(
            {
                "ok": True,
                "source": data.get("source"),
                "color": data.get("color"),
                "live_color": data.get("live_color"),
                "container": data.get("container"),
                "running": data.get("running"),
                "truncated": data.get("truncated", False),
                "note": data.get("note"),
                "lines_requested": lines,
                "filter": log_filter,
                **parsed,
            }
        )
