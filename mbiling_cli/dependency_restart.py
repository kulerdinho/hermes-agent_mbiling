"""Restart a supervised long-running process onto a newly installed dependency generation.

An install (``mbiling pm install --extra …``, a lazy extra, a plugin's Python requirements) publishes
a new PM generation; a running gateway or dashboard keeps importing from the one it booted on
(``pm.environments.activate_dependencies`` is a boot decision), so the new package stays invisible
until someone restarts it. A process that a supervisor brings back (s6, systemd, launchd) can do that
itself: it waits until no turn is running, exits, and boots straight into the new generation.

``updates.restart_after_install`` turns this off; ``updates.restart_after_install_poll_seconds`` is
how often a process checks.
"""

from __future__ import annotations

import logging
from typing import Callable, Optional

_log = logging.getLogger(__name__)

DEFAULT_POLL_SECONDS = 30.0
_probe_failure_logged = False


def settings() -> tuple[bool, float]:
    """``(enabled, poll_seconds)`` from the launch home's ``updates`` section."""
    from mbiling_cli.config import load_config

    section = load_config().get("updates") or {}
    enabled = section.get("restart_after_install", True) is not False
    try:
        poll = float(section.get("restart_after_install_poll_seconds", DEFAULT_POLL_SECONDS))
    except (TypeError, ValueError):
        poll = DEFAULT_POLL_SECONDS
    return enabled, max(1.0, poll)


def _probe() -> tuple[Optional[str], Optional[str]]:
    """``(restart_pending, restart_needed)``; ``restart_needed`` names the selected generation."""
    from pm.environments_adopt import restart_needed, restart_pending
    from pm.paths import repo_root

    return restart_pending(), restart_needed(repo_root())


def new_install_probe(probe: Callable[[], tuple[Optional[str], Optional[str]]] = _probe
                      ) -> Callable[[], Optional[str]]:
    """A check answering why this process must restart to load newly installed dependencies, or None.

    It fires for an install this process ran itself (``restart_pending``) and for a generation any
    other process published AFTER the check was created. A mismatch already present at creation is
    not one: a process that could not boot onto the selection would otherwise restart in a loop.
    An unreadable selection answers None: the process stays up."""
    try:
        baseline = probe()[1]
    except Exception:
        baseline = None

    def _reason() -> Optional[str]:
        global _probe_failure_logged
        try:
            pending, needed = probe()
        except Exception:
            if not _probe_failure_logged:
                _probe_failure_logged = True
                _log.warning("dependency generation probe failed; no automatic restart after installs",
                             exc_info=True)
            return None
        return pending or (needed if needed and needed != baseline else None)

    return _reason
