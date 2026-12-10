"""A supervised dashboard restarts itself between turns once newly installed dependencies await it.

Only a dashboard whose launcher brings it back when it exits arms this: the container's s6 service
declares it with ``MBILING_DASHBOARD_SUPERVISED=1``. A dashboard started by hand would just stop.
The exit goes through the retirement fence (proven idle, admission closed first), so no turn is cut
off; uvicorn then shuts down cleanly and the supervisor boots a fresh process on the new generation.
"""

from __future__ import annotations

import os
import threading
from typing import Callable, Mapping, Optional

_TRUTHY = {"1", "true", "yes", "on"}


def dashboard_supervised(env: Optional[Mapping[str, str]] = None) -> bool:
    env = os.environ if env is None else env
    return str(env.get("MBILING_DASHBOARD_SUPERVISED", "")).strip().lower() in _TRUTHY


def start_dependency_watchdog(server, *, reason_fn: Optional[Callable[[], Optional[str]]] = None,
                              fence=None, poll_s: float, max_polls: Optional[int] = None) -> threading.Thread:
    """Daemon thread that sets ``server.should_exit`` once a new dependency generation waits and the
    dashboard is provably idle. ``max_polls`` bounds the loop for tests only."""
    from mbiling_cli.web_server_skew_exit import _run_retirement_watchdog

    if reason_fn is None:
        from mbiling_cli.dependency_restart import new_install_probe

        reason_fn = new_install_probe()
    read_reason: Callable[[], Optional[str]] = reason_fn

    def _observe() -> Optional[str]:
        reason = read_reason()
        return f"Dashboard restarting between turns to load newly installed dependencies: {reason}" if reason else None

    return _run_retirement_watchdog(server, observe=_observe, fence=fence, poll_s=poll_s,
                                    max_polls=max_polls, thread_name="dependency-restart-watchdog")


def arm_dependency_restart(server) -> bool:
    """Start the watchdog when a supervisor restarts this dashboard and the setting allows it."""
    if not dashboard_supervised():
        return False
    from mbiling_cli.dependency_restart import settings

    enabled, poll_s = settings()
    if not enabled:
        return False
    start_dependency_watchdog(server, poll_s=poll_s)
    return True
