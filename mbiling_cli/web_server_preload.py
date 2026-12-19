"""Dashboard import warm-up: load what the first page views will need, off the event loop.

The dashboard imports most of its routes' code lazily, on the event loop, the first time a page
asks for it. On a host short of memory with a spinning disk, those imports took minutes after a
night idle (2026-12-11: one 219 s stall, and every request, static files included, waited behind
it). So the process records the modules it loaded after startup in ``cache/dashboard-preload.txt``
of its launch home, and the next start imports them in a background thread: disk waits there
release the GIL, so the loop keeps serving while the modules come in.

The record learns itself: nothing lists modules by hand, and a name that no longer imports is
dropped at the next save. ``dashboard.preload_imports`` turns it off;
``dashboard.preload_record_seconds`` sets how often the record is saved.
"""

from __future__ import annotations

import importlib
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Callable, Iterable, Optional

_log = logging.getLogger(__name__)

RECORD_NAME = "dashboard-preload.txt"
DEFAULT_RECORD_SECONDS = 300.0
_MODULE_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$")


def settings() -> tuple[bool, float]:
    """``(enabled, record_seconds)`` from the launch home's ``dashboard`` section."""
    from mbiling_cli.config import load_config

    section = load_config().get("dashboard") or {}
    enabled = section.get("preload_imports", True) is not False
    try:
        every = float(section.get("preload_record_seconds", DEFAULT_RECORD_SECONDS))
    except (TypeError, ValueError):
        every = DEFAULT_RECORD_SECONDS
    return enabled, max(10.0, every)


def record_path(home: Path) -> Path:
    return Path(home) / "cache" / RECORD_NAME


def read_record(path: Path) -> list[str]:
    """Recorded module names, in load order; a missing or unreadable record is an empty one."""
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return []
    return list(dict.fromkeys(n.strip() for n in lines if _MODULE_NAME.match(n.strip())))


def write_record(path: Path, names: Iterable[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text("".join(f"{n}\n" for n in names), encoding="utf-8")
    os.replace(tmp, path)


def preload(names: Iterable[str],
            import_module: Callable[[str], object] = importlib.import_module) -> tuple[int, list[str]]:
    """Import every name not loaded yet; ``(imported, failed_names)``. A failure never propagates:
    a module that imports only on another platform, or that left the code, just stays unloaded."""
    imported, failed = 0, []
    for name in names:
        if name in sys.modules:
            continue
        try:
            import_module(name)
            imported += 1
        except Exception:  # health: allow BLE001 -- any import error only leaves that module unloaded
            _log.debug("dashboard preload: %s not imported", name, exc_info=True)
            failed.append(name)
    return imported, failed


def merged_record(recorded: list[str], loaded: Iterable[str], baseline: set[str],
                  failed: set[str]) -> list[str]:
    """The record to save: what it held, plus modules loaded since startup, minus names that fail."""
    names = [n for n in recorded if n not in failed]
    known = set(names)
    for name in loaded:
        if name not in baseline and name not in known and name not in failed and _MODULE_NAME.match(name):
            names.append(name)
            known.add(name)
    return names


def start(home: Path, baseline: set[str], *, record_seconds: float,
          max_rounds: Optional[int] = None) -> threading.Thread:
    """Daemon thread: preload the record, then save what this process loads after ``baseline``.
    ``max_rounds`` bounds the save loop for tests only."""
    path = record_path(home)

    def _run() -> None:
        recorded = read_record(path)
        began = time.monotonic()
        imported, failed_names = preload(recorded)
        failed = set(failed_names)
        if recorded:
            _log.info("dashboard preload: %d modules imported in %.1fs (%d unavailable)",
                      imported, time.monotonic() - began, len(failed))
        rounds = 0
        while max_rounds is None or rounds < max_rounds:
            rounds += 1
            time.sleep(record_seconds)
            names = merged_record(recorded, list(sys.modules), baseline, failed)
            if names != recorded:
                try:
                    write_record(path, names)
                    recorded = names
                except OSError as exc:
                    _log.debug("dashboard preload record not saved: %s", exc)

    from agent.memory_provider import spawn_context_thread

    thread = spawn_context_thread(_run, name="dashboard-preload")
    thread.start()
    return thread


def arm_preload(home: Path) -> bool:
    """Start the warm-up for a dashboard that serves people (never a Desktop-owned backend, whose
    first hydration must not compete with a burst of imports) when the setting allows it."""
    from mbiling_cli.process_identity import is_desktop_owned_backend

    if is_desktop_owned_backend():
        return False
    enabled, every = settings()
    if not enabled:
        return False
    start(home, set(sys.modules), record_seconds=every)
    return True
