"""A dashboard its supervisor restarts (the container's s6 service) restarts itself between turns once
newly installed dependencies await it, so a package installed while it runs works without anyone
restarting it. It never exits mid-turn (the retirement fence proves idle and closes admission
first), and a dashboard started by hand, with nothing to bring it back, never arms this."""

from __future__ import annotations

from mbiling_cli import web_server_dependency_exit as watchdog


class _Server:
    should_exit = False


class _Fence:
    def __init__(self, idle: bool):
        self.idle, self.committed = idle, False

    def prepare(self):
        return {"ok": True, "idle": True, "token": "t"} if self.idle else {"ok": False, "idle": False}

    def commit(self, token):
        self.committed = token == "t"
        return {"ok": self.committed}


def _run(fence, reasons):
    server = _Server()
    seq = iter(reasons)
    thread = watchdog.start_dependency_watchdog(
        server, reason_fn=lambda: next(seq, reasons[-1]), fence=fence, poll_s=0.01,
        max_polls=len(reasons) + 2)
    thread.join(timeout=5)
    return server


def test_restarts_through_the_fence_once_an_install_waits():
    fence = _Fence(idle=True)
    assert _run(fence, [None, "g2 published", "g2 published"]).should_exit is True
    assert fence.committed is True


def test_a_busy_dashboard_waits_for_its_turns():
    fence = _Fence(idle=False)
    assert _run(fence, ["g2 published"] * 3).should_exit is False


def test_nothing_installed_keeps_it_running():
    fence = _Fence(idle=True)
    assert _run(fence, [None, None, None]).should_exit is False


def test_only_a_supervised_dashboard_arms(monkeypatch):
    started = []
    monkeypatch.setattr(watchdog, "start_dependency_watchdog", lambda server, **kw: started.append(kw))
    import mbiling_cli.dependency_restart as dependency_restart

    monkeypatch.setattr(dependency_restart, "settings", lambda: (True, 30.0))
    monkeypatch.delenv("MBILING_DASHBOARD_SUPERVISED", raising=False)
    assert watchdog.arm_dependency_restart(_Server()) is False

    monkeypatch.setenv("MBILING_DASHBOARD_SUPERVISED", "1")
    assert watchdog.arm_dependency_restart(_Server()) is True
    assert started == [{"poll_s": 30.0}]

    monkeypatch.setattr(dependency_restart, "settings", lambda: (False, 30.0))
    assert watchdog.arm_dependency_restart(_Server()) is False
