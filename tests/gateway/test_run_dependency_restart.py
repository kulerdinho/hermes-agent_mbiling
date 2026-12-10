"""A supervised gateway restarts itself between turns once newly installed dependencies await it.

It waits for running agent work, then takes the normal supervised restart route (exit 75, the
supervisor boots a fresh process on the new generation). Real asyncio; the runner is a stand-in
exposing only what the watcher reads.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

import mbiling_cli.dependency_restart as dependency_restart
from gateway import run_dependency_restart
from tests.waiting import async_wait_until


def _runner(work):
    restarts = []

    def request_restart(**kwargs):
        restarts.append(kwargs)
        runner._draining = True
        return True

    runner = SimpleNamespace(_running=True, _draining=False, _active_work_count=lambda: work[0],
                             request_restart=request_restart)
    return runner, restarts


def _install(monkeypatch, reasons, *, enabled=True):
    seq = iter(reasons)
    monkeypatch.setattr(dependency_restart, "settings", lambda: (enabled, 0.01))
    monkeypatch.setattr(dependency_restart, "new_install_probe", lambda: lambda: next(seq, reasons[-1]))


@pytest.mark.asyncio
async def test_restarts_once_the_running_turn_ends(monkeypatch):
    work = [1]
    runner, restarts = _runner(work)
    _install(monkeypatch, [None, "g2 published"])
    watcher = asyncio.ensure_future(run_dependency_restart.dependency_restart_watcher(runner))
    await asyncio.sleep(0.1)
    assert restarts == []  # a turn is running: never cut it off

    work[0] = 0
    await async_wait_until(lambda: restarts, timeout=5, what="supervised restart")
    assert restarts == [{"detached": False, "via_service": True}]
    await asyncio.wait_for(watcher, timeout=5)


@pytest.mark.asyncio
async def test_disabled_setting_never_restarts(monkeypatch):
    runner, restarts = _runner([0])
    _install(monkeypatch, ["g2 published"], enabled=False)
    watcher = asyncio.ensure_future(run_dependency_restart.dependency_restart_watcher(runner))
    await asyncio.sleep(0.1)
    assert restarts == []
    runner._running = False
    await asyncio.wait_for(watcher, timeout=5)


def test_arms_only_under_a_restarting_supervisor(monkeypatch):
    import gateway.restart as restart

    spawned = []
    runner = SimpleNamespace(_spawn_supervised=lambda factory, name: spawned.append(name))
    monkeypatch.setattr(restart, "is_gateway_supervisor_process", lambda: False)
    monkeypatch.setattr(restart, "is_container_restart_context", lambda: False)
    assert run_dependency_restart.arm_dependency_restart(runner) is False

    monkeypatch.setattr(restart, "is_gateway_supervisor_process", lambda: True)
    assert run_dependency_restart.arm_dependency_restart(runner) is True
    assert spawned == ["dependency_restart_watcher"]
